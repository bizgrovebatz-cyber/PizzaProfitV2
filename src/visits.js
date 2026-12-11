import { parseOaForm, scoreVisit, CRITICAL_POINTS } from './forms/oa.js';
import { IOWA_SECTIONS, IOWA_ITEMS, LEVELS } from './forms/iowa.js';
import { addDays, daysBetween, prettyDate } from './calendar.js';
import { transaction } from './db.js';

// Each store is due a DM visit every 7 days.
export const VISIT_EVERY_DAYS = 7;

export const getSetting = (db, key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
export const setSetting = (db, key, value) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);

export function currentOaForm(db) {
  const md = getSetting(db, 'oa_form');
  return md ? parseOaForm(md) : null;
}

export const visitForm = (visit) => JSON.parse(visit.form);
export const KIND = { dm: 'DM visit', self: 'Self OA' };

// Which form a visit uses: the full OA, a short visit on key items, or the Iowa food safety
// checklist on its own. Every type saves to the visit history and counts as a visit.
export const TYPES = { full: 'Full OA', quick: 'Quick visit', fse: 'Food safety' };
export const TYPE_NOTES = {
  full: 'Every OA item, Iowa food safety and DM focus. Scored out of 100 with stars.',
  quick: 'Criticals, the key OA items, and the Iowa Priority food safety items. Scored as a percent.',
  fse: 'The 36 Iowa food safety items only. Shows the share that passed.',
};
export const visitType = (visit) => (TYPES[visit.type] ? visit.type : 'full');
export function typeLabel(visit) {
  const t = visitType(visit);
  if (t === 'full') return KIND[visit.kind];
  if (t === 'quick') return visit.kind === 'self' ? 'Quick self OA' : 'Quick DM visit';
  return visit.kind === 'self' ? 'Food safety (self)' : 'Food safety check';
}

// The quick visit's OA items, picked by the owner on the Visit form page. Until then, these
// key areas: test pizzas, dough, dating and expired product, temperatures, pests, sinks,
// hygiene and uniform, the customer area, and cash handling.
const QUICK_DEFAULT_WORDS = [
  'pizza #1', 'pizza #2', 'dough in-use', 'dating', 'expired', 'temperature', 'end bake', 'pest',
  'sinks', 'hygiene', 'uniform', 'customer area', 'cash',
];
export function defaultQuickKeys(oa) {
  return oa.sections.flatMap((s) => s.items).filter((i) => QUICK_DEFAULT_WORDS.some((w) => i.label.toLowerCase().includes(w))).map((i) => i.key);
}
export function quickKeys(db, oa) {
  const saved = getSetting(db, 'quick_items');
  const all = new Set(oa.sections.flatMap((s) => s.items).map((i) => i.key));
  if (saved) {
    const keys = JSON.parse(saved).filter((k) => all.has(k));
    if (keys.length) return keys;
  }
  return defaultQuickKeys(oa);
}

const EMPTY_OA = { sections: [], criticals: [], focus: [], total: 0 };
export function formFor(db, type) {
  if (type === 'fse') return { oa: EMPTY_OA, iowa: IOWA_SECTIONS };
  const oa = currentOaForm(db);
  if (!oa) return null;
  if (type === 'full') return { oa, iowa: IOWA_SECTIONS };
  const keep = new Set(quickKeys(db, oa));
  const sections = oa.sections
    .map((s) => {
      const items = s.items.filter((i) => keep.has(i.key));
      return { ...s, items, points: items.reduce((t, i) => t + i.max, 0) };
    })
    .filter((s) => s.items.length);
  const iowa = IOWA_SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => i.level === 'P') })).filter((s) => s.items.length);
  return { oa: { sections, criticals: oa.criticals, focus: [], total: sections.reduce((t, s) => t + s.points, 0) }, iowa };
}

// The score for any visit type. stored is what goes in the visits table:
// full keeps OA points and stars; quick keeps a percent of its points; food safety keeps the
// percent of checked items (not N/A) that passed.
export function visitScore(form, answers, type) {
  const s = scoreVisit(form.oa, answers);
  const iowaItems = form.iowa.flatMap((g) => g.items);
  const val = (i) => answers.get(i.key)?.value;
  const iowa = {
    pass: iowaItems.filter((i) => val(i) === 'pass').length,
    fail: iowaItems.filter((i) => val(i) === 'fail').length,
    priorityFail: iowaItems.filter((i) => val(i) === 'fail' && i.level === 'P').length,
  };
  if (type === 'quick') {
    const pct = s.total ? Math.round((s.score / s.total) * 100) : 0;
    return { ...s, type, iowa, pct, stars: null, passed: pct >= 70, stored: { score: pct, stars: null } };
  }
  if (type === 'fse') {
    const checked = iowa.pass + iowa.fail;
    const pct = checked ? Math.round((iowa.pass / checked) * 100) : 100;
    return { ...s, type, iowa, pct, stars: null, passed: iowa.priorityFail === 0, stored: { score: pct, stars: null } };
  }
  return { ...s, type: 'full', iowa, pct: s.score, stored: { score: s.score, stars: s.stars } };
}

export function scoreLine(s) {
  if (s.type === 'quick') return `Quick visit score: ${s.score} of ${s.total} points (${s.pct}%)${s.passed ? '' : ', below 70%'}`;
  if (s.type === 'fse') return `Food safety: ${s.iowa.pass} of ${s.iowa.pass + s.iowa.fail} checked items passed (${s.pct}%)${s.iowa.priorityFail ? `, ${s.iowa.priorityFail} Priority fail${s.iowa.priorityFail === 1 ? '' : 's'}` : ''}`;
  return `OA score: ${s.score} of ${s.total}, ${s.stars} star${s.stars === 1 ? '' : 's'}${s.passed ? '' : ' (FAIL)'}`;
}

// A done visit's score as one short label, from its row in the visits table.
export function rowScore(v) {
  if (v.score === null || v.score === undefined) return '';
  const t = visitType(v);
  if (t === 'quick') return `${v.score}%`;
  if (t === 'fse') return `${v.score}% passed`;
  return `${v.score} pts, ${v.stars} star${v.stars === 1 ? '' : 's'}`;
}

// When each store was last visited by a DM and when the next visit is due.
export function dueList(db, stores, todayDate) {
  const last = db.prepare("SELECT MAX(visit_date) AS d FROM visits WHERE store_id = ? AND kind = 'dm' AND status = 'done'");
  const open = db.prepare("SELECT COUNT(*) AS n FROM action_items WHERE store_id = ? AND status != 'closed'");
  return stores.map((store) => {
    const lastDate = last.get(store.id)?.d || null;
    const due = lastDate ? addDays(lastDate, VISIT_EVERY_DAYS) : null;
    const daysLeft = due ? daysBetween(todayDate, due) : null;
    const state = !due || daysLeft < 0 ? 'overdue' : daysLeft === 0 ? 'due' : 'ok';
    return { store, lastDate, due, daysLeft, state, openItems: open.get(store.id).n };
  });
}

export function actionItems(db, storeId, { includeClosed = false } = {}) {
  return db
    .prepare(
      `SELECT a.*, v.visit_date FROM action_items a JOIN visits v ON v.id = a.visit_id
       WHERE a.store_id = ? ${includeClosed ? '' : "AND a.status != 'closed'"} ORDER BY a.priority DESC, a.id`,
    )
    .all(storeId);
}

export function createVisit(db, { store, user, kind, date, type = 'full' }) {
  if (!TYPES[type]) throw new Error('Unknown visit type.');
  const form = formFor(db, type);
  if (!form) throw new Error('No OA form yet.');
  const res = db
    .prepare('INSERT INTO visits (store_id, user_id, kind, type, visit_date, form) VALUES (?, ?, ?, ?, ?, ?)')
    .run(store.id, user.id, kind, type, date, JSON.stringify(form));
  return Number(res.lastInsertRowid);
}

export function answersFor(db, visitId) {
  const rows = db.prepare('SELECT item_key, section, value, note FROM visit_answers WHERE visit_id = ?').all(visitId);
  return new Map(rows.map((r) => [r.item_key, { section: r.section, value: r.value, note: r.note }]));
}

export function photosFor(db, visitId) {
  const rows = db.prepare('SELECT id, item_key FROM photos WHERE visit_id = ? ORDER BY id').all(visitId);
  const byKey = new Map();
  for (const r of rows) byKey.set(r.item_key, [...(byKey.get(r.item_key) || []), r.id]);
  return byKey;
}

// Every answerable item on a visit, with its section name in visit_answers.
export function visitItems(form) {
  return [
    ...form.oa.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: 'oa', sectionTitle: s.title }))),
    ...form.oa.criticals.map((c) => ({ ...c, section: 'critical' })),
    ...form.oa.focus.map((f) => ({ ...f, section: 'focus' })),
    ...form.iowa.flatMap((s) => s.items.map((i) => ({ ...i, section: 'iowa', group: s.title }))),
  ];
}

const VALID = {
  oa: (item, v) => v === '' || (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= item.max),
  critical: (item, v) => v === '' || v === 'found',
  focus: (item, v) => ['', 'ok', 'work', 'na'].includes(v),
  iowa: (item, v) => ['', 'pass', 'fail', 'na'].includes(v),
  followup: (item, v) => ['', 'fixed', 'open'].includes(v),
};

// Saves what's on the form. Values are checked against the visit's own form.
export function saveAnswers(db, visit, body, followups = []) {
  const form = visitForm(visit);
  const clip = (s, n) => String(s ?? '').trim().slice(0, n);
  const items = [...visitItems(form), ...followups.map((a) => ({ key: `fu${a.id}`, section: 'followup' }))];
  transaction(db, () => {
    const up = db.prepare(
      `INSERT INTO visit_answers (visit_id, item_key, section, value, note) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (visit_id, item_key) DO UPDATE SET value = excluded.value, note = excluded.note`,
    );
    for (const item of items) {
      const v = clip(body[`v_${item.key}`], 10);
      const note = clip(body[`n_${item.key}`], 2000);
      if (!VALID[item.section](item, v)) continue;
      up.run(visit.id, item.key, item.section, v, note);
    }
    db.prepare('UPDATE visits SET manager = ?, notes_store = ?, notes_private = ?, visit_date = ? WHERE id = ?').run(
      clip(body.manager, 120),
      clip(body.notes_store, 5000),
      clip(body.notes_private, 5000),
      /^\d{4}-\d{2}-\d{2}$/.test(body.visit_date) ? body.visit_date : visit.visit_date,
      visit.id,
    );
  });
}

// Items that need fixing, from a visit's answers: what turns into action items.
export function problemItems(form, answers) {
  const out = [];
  const a = (k) => answers.get(k) || { value: '', note: '' };
  for (const s of form.oa.sections) {
    for (const i of s.items) {
      const v = a(i.key).value;
      if (v !== '' && Number(v) < i.max) {
        out.push({ key: i.key, section: 'oa', title: `${s.title}: ${i.label} (${v} of ${i.max})`, note: a(i.key).note, priority: 0, needsPhoto: true });
      }
    }
  }
  for (const c of form.oa.criticals) {
    if (a(c.key).value === 'found') out.push({ key: c.key, section: 'critical', title: `Critical (−${CRITICAL_POINTS}): ${c.label}`, note: a(c.key).note, priority: 1, needsPhoto: true });
  }
  for (const s of form.iowa) {
    for (const i of s.items) {
      if (a(i.key).value === 'fail') {
        out.push({ key: i.key, section: 'iowa', level: i.level, title: `Iowa food safety (${LEVELS[i.level]}): ${i.label}`, note: a(i.key).note, priority: i.level === 'P' ? 1 : 0, needsPhoto: true });
      }
    }
  }
  for (const f of form.oa.focus) {
    if (a(f.key).value === 'work') out.push({ key: f.key, section: 'focus', title: `DM focus: ${f.label}`, note: a(f.key).note, priority: 0, needsPhoto: false });
  }
  return out;
}

// What still has to be filled in before a visit can be finished.
export function finishProblems(visit, answers, photos, followups = []) {
  const form = visitForm(visit);
  const problems = [];
  const score = scoreVisit(form.oa, answers);
  if (score.unanswered.length) problems.push(`Score every OA item (${score.unanswered.length} left).`);
  const iowaLeft = form.iowa.flatMap((s) => s.items).filter((i) => !answers.get(i.key)?.value).length;
  if (iowaLeft) problems.push(`Mark every Iowa food safety item Pass, Fail or N/A (${iowaLeft} left).`);
  for (const p of problemItems(form, answers)) {
    const missing = [!p.note && 'a note', p.needsPhoto && !(photos.get(p.key) || []).length && 'a photo'].filter(Boolean);
    if (missing.length) problems.push(`${p.title} needs ${missing.join(' and ')}.`);
  }
  if (visit.kind === 'dm') {
    const left = followups.filter((f) => !answers.get(`fu${f.id}`)?.value).length;
    if (left) problems.push(`Check off each action item from earlier visits (${left} left).`);
  }
  return problems;
}

export function finishVisit(db, visit, followups = []) {
  const form = visitForm(visit);
  const answers = answersFor(db, visit.id);
  const s = visitScore(form, answers, visitType(visit));
  transaction(db, () => {
    db.prepare("UPDATE visits SET status = 'done', score = ?, stars = ?, criticals = ?, finished_at = datetime('now') WHERE id = ?").run(
      s.stored.score,
      s.stored.stars,
      s.criticals.length,
      visit.id,
    );
    // A self OA stays the GM's own: it makes no action items and closes none.
    if (visit.kind !== 'dm') return;
    const ins = db.prepare('INSERT INTO action_items (store_id, visit_id, item_key, section, title, note, priority) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const p of problemItems(form, answers)) ins.run(visit.store_id, visit.id, p.key, p.section, p.title, p.note, p.priority);
    for (const f of followups) {
      const v = answers.get(`fu${f.id}`)?.value;
      if (v === 'fixed') {
        db.prepare("UPDATE action_items SET status = 'closed', closed_visit_id = ?, closed_at = datetime('now') WHERE id = ?").run(visit.id, f.id);
      } else if (v === 'open') {
        db.prepare("UPDATE action_items SET status = 'open' WHERE id = ?").run(f.id);
      }
    }
  });
}

// The visit report for the store. Private notes stay out of it.
export function visitReport(db, visit, store, author) {
  const form = visitForm(visit);
  const answers = answersFor(db, visit.id);
  const s = visitScore(form, answers, visitType(visit));
  const problems = problemItems(form, answers);
  const priorityFails = problems.filter((p) => p.section === 'iowa' && p.level === 'P');
  const lines = [];
  const add = (...l) => lines.push(...l);
  add(`${typeLabel(visit)}: store ${store.number} ${store.town}, ${prettyDate(visit.visit_date)}`);
  add(`Visited by ${author || 'DM'}${visit.manager ? `; manager in charge: ${visit.manager}` : ''}`, '');
  if (priorityFails.length) {
    add('PRIORITY FOOD SAFETY ISSUES (Iowa Food Code), fix right away:');
    for (const p of priorityFails) add(`- ${p.title.replace(/^Iowa food safety \(Priority\): /, '')}${p.note ? ` (${p.note})` : ''}`);
    add('');
  }
  add(scoreLine(s));
  for (const sec of s.sections) add(`- ${sec.title}: ${sec.got} of ${sec.points}`);
  if (s.criticals.length) add(`- Criticals found: ${s.criticals.length} (−${CRITICAL_POINTS * s.criticals.length})`);
  add('');
  const list = (title, items) => {
    if (!items.length) return;
    add(title);
    for (const p of items) add(`- ${p.title}${p.note ? `: ${p.note}` : ''}`);
    add('');
  };
  list('Critical items found:', problems.filter((p) => p.section === 'critical'));
  list('Items scored short:', problems.filter((p) => p.section === 'oa'));
  list('Other Iowa food safety items to fix:', problems.filter((p) => p.section === 'iowa' && p.level !== 'P'));
  list('DM focus points to work on:', problems.filter((p) => p.section === 'focus'));
  if (visit.kind === 'dm') {
    const closed = db.prepare('SELECT title FROM action_items WHERE closed_visit_id = ?').all(visit.id);
    if (closed.length) {
      add('Fixed since the last visit:');
      for (const c of closed) add(`- ${c.title}`);
      add('');
    }
    const stillOpen = db.prepare("SELECT title FROM action_items WHERE store_id = ? AND status != 'closed' AND visit_id != ?").all(visit.store_id, visit.id);
    if (stillOpen.length) {
      add('Still open from earlier visits:');
      for (const c of stillOpen) add(`- ${c.title}`);
      add('');
    }
  }
  if (visit.notes_store) add('Notes:', visit.notes_store, '');
  if (!problems.length) add('No items to fix. Great visit.', '');
  const short = s.type === 'full' ? `${s.score}/${s.total}, ${s.stars} stars` : s.type === 'quick' ? `quick visit ${s.pct}%` : `food safety ${s.pct}% passed`;
  const subject = `Store ${store.number} ${store.town} visit ${visit.visit_date}: ${short}`;
  return { subject, text: lines.join('\n').trim(), score: s, priorityFails, problems };
}

export { IOWA_ITEMS };
