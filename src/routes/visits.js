import express from 'express';
import multer from 'multer';
import { storesFor, canSeeStore, can } from '../permissions.js';
import { today, addDays, prettyDate, periodFor } from '../calendar.js';
import { parseOaForm, formProblems, choicesFor, CRITICAL_POINTS } from '../forms/oa.js';
import { LEVELS, IOWA_ITEMS } from '../forms/iowa.js';
import { buildTable, formatValue, goalLabel, METRIC, RANKED } from '../metrics.js';
import {
  KIND, TYPES, TYPE_NOTES, typeLabel, visitType, visitScore, rowScore, quickKeys, defaultQuickKeys, dueList, actionItems, createVisit, answersFor, photosFor, saveAnswers, finishProblems, finishVisit,
  visitReport, visitForm, currentOaForm, getSetting, setSetting, VISIT_EVERY_DAYS,
} from '../visits.js';
import { html, layout, csrfField, raw } from '../views.js';
import { asset } from '../assets.js';

const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);
const STAR = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
const qs = (req) => `_csrf=${encodeURIComponent(req.session?.csrf || '')}`;

export function visitsRoutes({ db, timeZone }) {
  const r = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    // Browsers send every empty photo box as a file, so the file count allows one per item.
    limits: { fileSize: 10 * 1024 * 1024, files: 300, fields: 1000, fieldSize: 20000 },
  });
  const uploadMw = (req, res, next) =>
    upload.any()(req, res, (err) => {
      if (err) return res.status(400).send(layout(req, { title: 'Upload problem', flash: { type: 'error', text: `The photos couldn’t be saved: ${err.message}. Try smaller photos.` }, body: html`<p><a href="javascript:history.back()">Go back</a></p>` }));
      next();
    });

  const isDmUser = (user) => can(user, 'audits.run');
  const userName = (id) => db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name || '';
  const storeById = (id) => db.prepare('SELECT * FROM stores WHERE id = ?').get(id);

  function savePhotos(req, visit, { actionItemId } = {}) {
    const ins = db.prepare('INSERT INTO photos (store_id, visit_id, item_key, action_item_id, mime, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)');
    let skipped = 0;
    for (const f of req.files || []) {
      if (!f.size) continue;
      if (!PHOTO_TYPES.has(f.mimetype)) {
        skipped++;
        continue;
      }
      const key = f.fieldname.startsWith('p_') ? f.fieldname.slice(2).slice(0, 20) : null;
      ins.run(visit?.store_id ?? req.storeId, visit?.id ?? null, key, actionItemId ?? null, f.mimetype, f.buffer, req.user.id);
    }
    return skipped;
  }

  // Can this user open the visit? GMs see DM visits and self OAs of their own store.
  function loadVisit(req, res) {
    const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(Number(req.params.id));
    if (!visit || !canSeeStore(db, req.user, visit.store_id)) {
      res.status(404).send('Visit not found.');
      return null;
    }
    return visit;
  }

  // ----- Home: who is due, open action items, recent visits
  r.get('/', (req, res) => {
    const now = today(timeZone);
    const stores = storesFor(db, req.user);
    const form = currentOaForm(db);
    const dm = isDmUser(req.user);
    const ids = stores.map((s) => s.id);
    const ph = ids.map(() => '?').join(',') || 'NULL';
    const drafts = ids.length
      ? db.prepare(`SELECT v.*, s.number, s.town FROM visits v JOIN stores s ON s.id = v.store_id WHERE v.status = 'draft' AND v.user_id = ? AND v.store_id IN (${ph})`).all(req.user.id, ...ids)
      : [];
    const recent = ids.length
      ? db
          .prepare(
            `SELECT v.*, s.number, s.town, u.name AS by_name FROM visits v JOIN stores s ON s.id = v.store_id
             LEFT JOIN users u ON u.id = v.user_id WHERE v.status = 'done' AND v.store_id IN (${ph})
             ORDER BY v.visit_date DESC, v.id DESC LIMIT 40`,
          )
          .all(...ids)
      : [];
    // Pick the form when starting: full OA, quick visit or food safety. Drafts show as Continue links.
    const startButton = (store, kind) => {
      const mine = drafts.filter((d) => d.store_id === store.id && d.kind === kind);
      const types = Object.keys(TYPES).filter((t) => form || t === 'fse');
      return html`<div class="start-visit">
        ${mine.map((d) => html`<a class="button secondary small" href="/visits/${d.id}">Continue ${TYPES[visitType(d)].toLowerCase()}</a>`)}
        <form method="post" action="/visits/new" class="inline">${csrfField(req)}<input type="hidden" name="store" value="${store.id}"><input type="hidden" name="kind" value="${kind}">
          <select name="type" aria-label="Form">${types.map((t) => html`<option value="${t}" title="${TYPE_NOTES[t]}">${t === 'full' && kind === 'self' ? 'Self OA' : TYPES[t]}</option>`)}</select>
          <button class="small">Start</button></form>
      </div>`;
    };

    const due = dueList(db, stores, now);
    const dueTable = html`<table class="due-table">
      <thead><tr><th>Store</th><th>Last DM visit</th><th>Next due</th><th>Open items</th><th></th></tr></thead>
      <tbody>${due.map(
        (d) => html`<tr>
          <td>${d.store.number} <span class="muted">${d.store.town}</span></td>
          <td>${d.lastDate ? prettyDate(d.lastDate) : 'Never'}</td>
          <td class="${d.state === 'overdue' ? 'bad' : d.state === 'due' ? 'warn-cell' : ''}">${d.due
            ? d.state === 'overdue' ? `${prettyDate(d.due)} (${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'} late)` : d.state === 'due' ? 'Today' : prettyDate(d.due)
            : 'Now'}</td>
          <td class="num">${d.openItems ? html`${d.openItems}<span class="sr"> open items</span>` : ''}</td>
          <td class="start-cell">${dm ? startButton(d.store, 'dm') : can(req.user, 'audits.self') && startButton(d.store, 'self')}</td>
        </tr>`,
      )}</tbody>
    </table>`;

    // Open action items, with a "fixed" form for the store team.
    const items = stores.flatMap((s) => actionItems(db, s.id).map((a) => ({ ...a, store: s })));
    const itemRow = (a) => html`<li class="${a.priority && 'bad-text'}">
      <strong>${a.store.number}</strong> ${a.title}${a.note && html` <span class="note">${a.note}</span>`}
      <span class="note">from ${prettyDate(a.visit_date)}</span>
      ${a.status === 'fixed'
        ? html`<span class="tag">marked fixed${a.fixed_note ? `: ${a.fixed_note}` : ''}, waiting for the next DM visit</span>`
        : html`<details class="fix"><summary>Mark fixed</summary>
            <form method="post" action="/visits/actions/${a.id}/fixed?${qs(req)}" enctype="multipart/form-data">
              <input type="text" name="note" placeholder="What was done" maxlength="500" required>
              <input type="file" name="photo" accept="image/*" capture="environment" data-shrink required>
              <button class="small">Save</button>
            </form></details>`}
    </li>`;

    const body = html`<h1>Store visits</h1>
      ${!form &&
      (can(req.user, 'audits.manageForm')
        ? html`<p class="flash warn">Add the OA form to start full and quick visits: <a href="/visits/form">Visit form</a>. Food safety visits work now.</p>`
        : html`<p class="flash warn">The owner hasn’t added the OA form yet, so only food safety visits can start.</p>`)}
      ${can(req.user, 'audits.manageForm') && form && html`<p class="note"><a href="/visits/form">Visit form and report settings</a></p>`}
      <p>Each store is due a DM visit every ${VISIT_EVERY_DAYS} days. Late visits show in red.</p>
      <p class="note">${Object.keys(TYPES).map((t) => html`<strong>${TYPES[t]}</strong>: ${TYPE_NOTES[t]} `)}Every type saves to the visit history and counts as the store’s visit.</p>
      ${dueTable}
      <h2>Open action items</h2>
      ${items.length ? html`<ul class="actions">${items.map(itemRow)}</ul>` : html`<p class="muted">None open.</p>`}
      <h2>Past visits</h2>
      ${recent.length
        ? html`<table><thead><tr><th>Date</th><th>Store</th><th>Type</th><th>By</th><th class="num">Score</th><th>Stars</th></tr></thead><tbody>
          ${recent.map(
            (v) => html`<tr>
              <td><a href="/visits/${v.id}">${prettyDate(v.visit_date)}</a></td>
              <td>${v.number} <span class="muted">${v.town}</span></td>
              <td>${typeLabel(v)}</td><td>${v.by_name}</td>
              <td class="num ${v.score < 70 ? 'bad' : ''}">${rowScore(v).replace(/, \d stars?$/, '')}</td>
              <td>${v.stars !== null && html`<span title="${v.stars} stars">${STAR(v.stars)}</span>`}</td>
            </tr>`,
          )}</tbody></table>`
        : html`<p class="muted">No visits yet.</p>`}
      <script src="${asset('/photos.js')}"></script>`;
    res.send(layout(req, { title: 'Store visits', body }));
  });

  // ----- Start a visit
  r.post('/new', (req, res) => {
    const store = storeById(Number(req.body.store));
    const kind = req.body.kind === 'self' ? 'self' : 'dm';
    const allowed = kind === 'dm' ? isDmUser(req.user) : can(req.user, 'audits.self');
    if (!store || !allowed || !canSeeStore(db, req.user, store.id)) return res.status(403).send('Not allowed.');
    const type = TYPES[req.body.type] ? req.body.type : 'full';
    const existing = db.prepare("SELECT id FROM visits WHERE store_id = ? AND user_id = ? AND kind = ? AND type = ? AND status = 'draft'").get(store.id, req.user.id, kind, type);
    if (existing) return res.redirect(`/visits/${existing.id}`);
    if (type !== 'fse' && !currentOaForm(db)) return res.redirect('/visits');
    const id = createVisit(db, { store, user: req.user, kind, type, date: today(timeZone) });
    res.redirect(`/visits/${id}`);
  });

  // ----- The owner's form page
  const quickCard = (req, form) => {
    const picked = new Set(quickKeys(db, form));
    const points = form.sections.flatMap((s) => s.items).filter((i) => picked.has(i.key)).reduce((t, i) => t + i.max, 0);
    return html`<form method="post" action="/visits/quick" class="card">
      ${csrfField(req)}
      <h2 style="margin-top:0">Quick visit items</h2>
      <p class="note">A quick visit scores the items ticked here (now ${picked.size} items, ${points} points) plus every critical and the
        ${IOWA_ITEMS.filter((i) => i.level === 'P').length} Iowa Priority food safety items. It shows as a percent. Saving the OA form again can change the item list, so check this after.</p>
      ${form.sections.map((s) => html`<fieldset class="quick-pick"><legend>${s.title}</legend>
        ${s.items.map((i) => html`<label class="check"><input type="checkbox" name="item" value="${i.key}" ${picked.has(i.key) && 'checked'}> ${i.label} <span class="note">${i.max} pt${i.max === 1 ? '' : 's'}</span></label>`)}
      </fieldset>`)}
      <button class="secondary">Save quick visit items</button>
      <button class="link" name="reset" value="1">Go back to the suggested items</button>
    </form>`;
  };

  const formPage = (req, { flash, text } = {}) => {
    const md = text ?? getSetting(db, 'oa_form') ?? '';
    const form = md ? parseOaForm(md) : null;
    return layout(req, {
      title: 'Visit form',
      flash,
      body: html`<h1>Visit form</h1>
        <p>The OA form is Domino’s material, so it’s kept only in this app’s database, not in its code.
          Paste it below, or choose the file, in the same layout as <em>oa-form-items.md</em>.</p>
        ${form &&
        html`<div class="card"><strong>${text !== undefined ? 'Preview' : 'In use'}:</strong> ${form.total} points in ${form.sections.length} sections
          (${form.sections.map((s) => `${s.title} ${s.points}`).join(', ')}), ${form.criticals.length} criticals at −${CRITICAL_POINTS},
          ${form.focus.length} DM focus points. Iowa food safety (2017 FDA Food Code, 36 items) is built in.</div>`}
        <form method="post" action="/visits/form?${qs(req)}" enctype="multipart/form-data" class="card">
          <label for="oa">OA form</label>
          <textarea id="oa" name="oa" rows="14" style="width:100%;font-family:monospace">${md}</textarea>
          <label for="oafile">Or choose the file</label>
          <input type="file" id="oafile" name="oafile" accept=".md,.txt,text/plain,text/markdown">
          <button>Save form</button>
        </form>
        ${form && text === undefined && quickCard(req, form)}
        <form method="post" action="/visits/settings" class="card">
          ${csrfField(req)}
          <h2 style="margin-top:0">Visit reports</h2>
          <p class="note">Reports open in your email app addressed to the store’s email (set on the Stores page), copied to this address.</p>
          <label for="cc">Copy reports to</label>
          <input type="email" id="cc" name="cc" value="${getSetting(db, 'report_cc') || ''}">
          <button class="secondary">Save</button>
        </form>`,
    });
  };

  r.get('/form', (req, res) => {
    if (!can(req.user, 'audits.manageForm')) return res.status(403).send('Not allowed.');
    res.send(formPage(req, { flash: req.query.msg === 'saved' && { type: 'ok', text: 'Saved.' } }));
  });

  r.post('/form', uploadMw, (req, res) => {
    if (!can(req.user, 'audits.manageForm')) return res.status(403).send('Not allowed.');
    const file = (req.files || []).find((f) => f.fieldname === 'oafile' && f.size);
    const text = (file ? file.buffer.toString('utf8') : String(req.body.oa || '')).slice(0, 100000);
    const problems = formProblems(parseOaForm(text));
    if (problems.length) return res.status(400).send(formPage(req, { text, flash: { type: 'error', text: problems.join(' ') } }));
    setSetting(db, 'oa_form', text);
    res.redirect('/visits/form?msg=saved');
  });

  r.post('/quick', (req, res) => {
    if (!can(req.user, 'audits.manageForm')) return res.status(403).send('Not allowed.');
    const form = currentOaForm(db);
    if (!form) return res.redirect('/visits/form');
    const all = new Set(form.sections.flatMap((s) => s.items).map((i) => i.key));
    const keys = req.body.reset ? defaultQuickKeys(form) : [].concat(req.body.item || []).filter((k) => all.has(k));
    if (!keys.length) return res.status(400).send(formPage(req, { flash: { type: 'error', text: 'Tick at least one item for the quick visit.' } }));
    setSetting(db, 'quick_items', JSON.stringify(keys));
    res.redirect('/visits/form?msg=saved');
  });

  r.post('/settings', (req, res) => {
    if (!can(req.user, 'audits.manageForm')) return res.status(403).send('Not allowed.');
    const cc = String(req.body.cc || '').trim();
    if (cc && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cc)) return res.status(400).send(formPage(req, { flash: { type: 'error', text: 'That email address doesn’t look right.' } }));
    setSetting(db, 'report_cc', cc);
    res.redirect('/visits/form?msg=saved');
  });

  // ----- Photos
  r.get('/photos/:id', (req, res) => {
    const p = db.prepare('SELECT store_id, mime, data FROM photos WHERE id = ?').get(Number(req.params.id));
    if (!p || !canSeeStore(db, req.user, p.store_id)) return res.status(404).send('Not found.');
    res.set({ 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
    res.send(Buffer.from(p.data));
  });

  // ----- The store team marks an action item fixed, with a photo
  r.post('/actions/:id/fixed', uploadMw, (req, res) => {
    const a = db.prepare('SELECT * FROM action_items WHERE id = ?').get(Number(req.params.id));
    if (!a || !canSeeStore(db, req.user, a.store_id) || !(isDmUser(req.user) || can(req.user, 'audits.self'))) return res.status(404).send('Not found.');
    const hasPhoto = (req.files || []).some((f) => f.size && PHOTO_TYPES.has(f.mimetype));
    const note = String(req.body.note || '').trim().slice(0, 500);
    if (!hasPhoto || !note) return res.status(400).send(layout(req, { title: 'Mark fixed', flash: { type: 'error', text: 'Add a short note and a photo to mark it fixed.' }, body: html`<p><a href="/visits">Back to visits</a></p>` }));
    req.storeId = a.store_id;
    savePhotos(req, null, { actionItemId: a.id });
    db.prepare("UPDATE action_items SET status = 'fixed', fixed_note = ?, fixed_by = ?, fixed_at = datetime('now') WHERE id = ? AND status != 'closed'").run(note, req.user.id, a.id);
    res.redirect('/visits');
  });

  // ----- One visit: the form while it's a draft, the report once done
  const scorecard = (store, date) => {
    const period = periodFor(date);
    const end = addDays(date, -1) < period.start ? period.start : addDays(date, -1);
    const table = buildTable(db, [store], { start: period.start, end });
    const row = table.storeRows[0];
    if (!row?.hasData) return '';
    return html`<div class="card scorecard">
      <strong>2027 bonus scorecard</strong> <span class="note">P${period.period} ${period.year} to date</span>
      <div class="ranks">${RANKED.map((m) => {
        const meta = METRIC[m.key];
        return html`<div class="rank ${row.status[m.key] || ''}">
          <div class="note">${meta.label}</div>
          <div class="big">${formatValue(meta.unit, row.values[m.key])}</div>
          <div class="note">${row.goals[m.key] !== undefined ? `goal ${goalLabel(m.key, row.goals[m.key])}` : 'no goal'}</div>
        </div>`;
      })}</div></div>`;
  };

  const photoThumbs = (ids) => (ids || []).map((id) => html`<a href="/visits/photos/${id}" target="_blank"><img class="thumb" src="/visits/photos/${id}" alt="photo"></a>`);

  function editPage(req, visit, { flash, problems } = {}) {
    const store = storeById(visit.store_id);
    const form = visitForm(visit);
    const answers = answersFor(db, visit.id);
    const photos = photosFor(db, visit.id);
    const followups = visit.kind === 'dm' ? actionItems(db, visit.store_id).filter((a) => a.visit_id !== visit.id) : [];
    const a = (k) => answers.get(k) || { value: '', note: '' };
    const type = visitType(visit);
    const s = visitScore(form, answers, type);
    const rightText = type === 'full'
      ? `${s.stars} star${s.stars === 1 ? '' : 's'}${s.passed ? '' : ' · FAIL'}`
      : type === 'quick' ? `${s.pct}%${s.passed ? '' : ' · under 70%'}` : `${s.iowa.fail} failed${s.iowa.priorityFail ? ' · Priority' : ''}`;

    const CAMERA = raw('<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3v13H4z"/><circle cx="12" cy="13" r="4"/></svg>');
    const camera = (key) => html`<label class="camera ${(photos.get(key) || []).length && 'has'}" title="Add a photo">${CAMERA}<span class="sr">Photo</span>
      <input type="file" name="p_${key}" accept="image/*" capture="environment" data-shrink aria-label="Add a photo"></label>`;
    const extras = (key) => html`<div class="extras">
      <input type="text" name="n_${key}" value="${a(key).note}" placeholder="Note" maxlength="2000" aria-label="Note">
      ${photoThumbs(photos.get(key))}
    </div>`;
    // Big answer buttons: radio buttons styled as buttons, so the form works without scripts too.
    const answerButtons = (key, choices, { photo = true } = {}) => html`<div class="answers">
      ${choices.map(([v, label, tone], n) => html`<input type="radio" id="r_${key}_${n}" name="v_${key}" value="${v}" ${String(a(key).value) === String(v) && 'checked'}><label for="r_${key}_${n}" class="${tone}">${label}</label>`)}
      ${photo && camera(key)}
    </div>`;
    const oaChoices = (i) => choicesFor(i).map(([v, label]) => [v, i.kind === 'yesno' ? (v ? 'Yes' : 'No') : label, v === i.max ? 'yes' : v === 0 ? 'no' : 'mid']);
    const needs = (text = 'Photo and note required. This becomes an action item for the GM.') => html`<div class="needs">${text}</div>`;
    const failing = (section, key, max) => {
      const v = a(key).value;
      if (v === '') return false;
      if (section === 'oa') return Number(v) < max;
      return { critical: 'found', iowa: 'fail', focus: 'work' }[section] === v;
    };
    const item = (section, key, label, buttons, { max, note } = {}) => html`<div class="item ${failing(section, key, max) && 'failed'}" data-section="${section}" data-key="${key}" ${max !== undefined && raw(`data-max="${max}"`)}>
      <div class="label"><span>${label}</span>${note && html`<span class="note">${note}</span>`}</div>
      ${buttons}${needs(section === 'focus' ? 'Add a note. This becomes an action item.' : undefined)}${extras(key)}
    </div>`;
    const stepNav = html`<div class="step-nav"><button type="button" class="secondary back">Back</button><button type="button" class="next">Next</button></div>`;
    const section = (title, sub, content, { id } = {}) => html`<details class="visit-sec" open ${id && raw(`id="${id}"`)} data-title="${title}">
      <summary><strong>${title}</strong> ${sub && html`<span class="note">${sub}</span>`}</summary>${content}${stepNav}</details>`;

    const oaSection = (sec) => {
      const got = s.sections.find((x) => x.key === sec.key)?.got ?? 0;
      return section(sec.title, html`<span data-sec-score="${sec.key}">${got}</span> of ${sec.points}`, sec.items.map((i) =>
        item('oa', i.key, html`${i.group ? html`<span class="note">${i.group}</span> ` : ''}${i.label}`, answerButtons(i.key, oaChoices(i)), { max: i.max, note: `${i.max} pt${i.max === 1 ? '' : 's'}` }),
      ));
    };
    const answeredCount = [...form.oa.sections.flatMap((x) => x.items), ...form.iowa.flatMap((g) => g.items)].filter((i) => a(i.key).value !== '').length;
    const itemCount = form.oa.sections.reduce((t, x) => t + x.items.length, 0) + form.iowa.reduce((t, g) => t + g.items.length, 0);

    const body = html`<div class="visit-head" data-type="${type}" data-total="${s.total}" data-critical="${CRITICAL_POINTS}">
        <div class="row"><a href="/visits" style="color:var(--navy-muted);text-decoration:none">‹ ${store.number} ${store.town}</a><span class="where" data-where>${typeLabel(visit)}</span></div>
        <div class="row"><span class="pts"><span data-score>${type === 'fse' ? s.iowa.pass : s.score}</span> ${type === 'fse' ? 'passed' : type === 'quick' ? `of ${s.total} pts` : 'pts'}</span><span class="stars ${!s.passed && 'fail'}" data-stars>${rightText}</span></div>
        <div class="bar"><div data-progress style="width:${itemCount ? Math.round((answeredCount / itemCount) * 100) : 0}%"></div></div>
        <div class="where" data-summary>${answeredCount} of ${itemCount} answered${s.criticals.length ? ` · ${s.criticals.length} critical (−${CRITICAL_POINTS * s.criticals.length})` : ''}</div>
      </div>
      ${problems && problems.length > 0 && html`<div class="flash error"><strong>Before you finish:</strong><ul>${problems.map((p) => html`<li>${p}</li>`)}</ul></div>`}
      ${scorecard(store, visit.visit_date)}
      <form method="post" action="/visits/${visit.id}?${qs(req)}" enctype="multipart/form-data" class="visit-form">
        ${section('Visit details', '', html`<div class="item">
          <label>Date <input type="date" name="visit_date" value="${visit.visit_date}"></label>
          <label>Manager in charge <input type="text" name="manager" value="${visit.manager}" maxlength="120"></label>
        </div>`)}
        ${followups.length > 0 &&
        section('Action items from earlier visits', 'Close what’s fixed', followups.map(
          (f) => html`<div class="item" data-section="followup" data-key="fu${f.id}">
            <div class="label ${f.priority && 'bad-text'}"><span>${f.title}</span><span class="note">${prettyDate(f.visit_date)}</span></div>
            ${f.note && html`<div class="note">${f.note}</div>`}
            ${f.status === 'fixed' && html`<div class="note">Store marked it fixed: ${f.fixed_note}</div>`}
            ${photoThumbs(db.prepare('SELECT id FROM photos WHERE action_item_id = ?').all(f.id).map((p) => p.id))}
            ${answerButtons(`fu${f.id}`, [['fixed', 'Fixed, close it', 'yes'], ['open', 'Still open', 'no']], { photo: false })}
            <div class="extras"><input type="text" name="n_fu${f.id}" value="${a(`fu${f.id}`).note}" placeholder="Note" maxlength="2000" aria-label="Note"></div>
          </div>`,
        ))}
        ${form.oa.criticals.length > 0 && section('Critical operations elements', `−${CRITICAL_POINTS} each`, form.oa.criticals.map((c) =>
          item('critical', c.key, html`<span class="note">${c.group}</span> ${c.label}`, html`<div class="answers">
            <input type="checkbox" id="r_${c.key}" name="v_${c.key}" value="found" ${a(c.key).value === 'found' && 'checked'}><label for="r_${c.key}" class="no">Found</label>${camera(c.key)}</div>`),
        ))}
        ${form.oa.sections.map(oaSection)}
        ${section('Iowa food safety', `${type === 'quick' ? 'Priority items only · ' : ''}${type === 'fse' ? '' : 'Not scored · '}2017 FDA Food Code as adopted by Iowa (IAC 481-31)`, form.iowa.map(
          (g) => html`<h4>${g.title}</h4>${g.items.map((i) =>
            item('iowa', i.key, html`<span class="tag lvl-${i.level}" title="${LEVELS[i.level]}">${i.level}</span> ${i.label}`, answerButtons(i.key, [['pass', 'Pass', 'yes'], ['fail', 'Fail', 'no'], ['na', 'N/A', '']])),
          )}`,
        ))}
        ${form.oa.focus.length > 0 &&
        section('DM focus', 'Not scored', form.oa.focus.map((f) =>
          item('focus', f.key, f.label, answerButtons(f.key, [['ok', 'OK', 'yes'], ['work', 'Needs work', 'no'], ['na', 'N/A', '']])),
        ))}
        ${section('Notes and finish', '', html`<div class="item">
          <label for="notes_store">Notes for the store <span class="note">(go in the report)</span></label>
          <textarea id="notes_store" name="notes_store" rows="4">${visit.notes_store}</textarea>
          ${visit.kind === 'dm' && html`<label for="notes_private">Private notes <span class="note">(only DMs and the owner see these)</span></label>
          <textarea id="notes_private" name="notes_private" rows="3">${visit.notes_private}</textarea>`}
        </div>`)}
        <div class="sticky-actions">
          <button name="action" value="save" class="secondary">Save</button>
          <button name="action" value="finish">Finish visit</button>
        </div>
      </form>
      <form method="post" action="/visits/${visit.id}/delete" class="inline">${csrfField(req)}<button class="link">Delete this draft</button></form>
      <script src="${asset('/photos.js')}"></script>
      <script src="${asset('/visit.js')}"></script>`;
    return layout(req, { title: `${typeLabel(visit)} ${store.number}`, body, flash });
  }

  function reportPage(req, visit) {
    const store = storeById(visit.store_id);
    const author = userName(visit.user_id);
    const rep = visitReport(db, visit, store, author);
    const photos = photosFor(db, visit.id);
    const to = store.email || '';
    const cc = getSetting(db, 'report_cc') || '';
    const mailto = `mailto:${encodeURIComponent(to)}?${[cc && `cc=${encodeURIComponent(cc)}`, `subject=${encodeURIComponent(rep.subject)}`, `body=${encodeURIComponent(rep.text)}`].filter(Boolean).join('&')}`;
    const lastSelf = visit.kind === 'dm' && visitType(visit) === 'full' && db.prepare("SELECT score, stars, visit_date FROM visits WHERE store_id = ? AND kind = 'self' AND type = 'full' AND status = 'done' AND visit_date <= ? ORDER BY visit_date DESC LIMIT 1").get(visit.store_id, visit.visit_date);
    const body = html`<h1>${typeLabel(visit)}: ${store.number} ${store.town}, ${prettyDate(visit.visit_date)}</h1>
      ${rep.priorityFails.length > 0 &&
      html`<div class="flash error"><strong>Priority food safety issues</strong><ul>${rep.priorityFails.map((p) => html`<li>${p.title.replace(/^Iowa food safety \(Priority\): /, '')}${p.note ? ` (${p.note})` : ''}</li>`)}</ul></div>`}
      <div class="card">
        ${rep.score.type === 'full'
          ? html`<div class="big-score ${rep.score.passed ? '' : 'bad-text'}">${rep.score.score} <span class="note">of ${rep.score.total}</span> ${STAR(rep.score.stars)}${rep.score.passed ? '' : ' FAIL'}</div>`
          : html`<div class="big-score ${rep.score.passed ? '' : 'bad-text'}">${rep.score.pct}% <span class="note">${rep.score.type === 'quick' ? `${rep.score.score} of ${rep.score.total} pts` : `${rep.score.iowa.pass} of ${rep.score.iowa.pass + rep.score.iowa.fail} checked items passed`}</span></div>`}
        <p class="note">By ${author}${visit.manager ? ` · manager in charge ${visit.manager}` : ''}${lastSelf ? ` · the store’s last self OA (${prettyDate(lastSelf.visit_date)}) scored ${lastSelf.score}` : ''}</p>
        <ul>${rep.score.sections.map((sec) => html`<li>${sec.title}: ${sec.got} of ${sec.points}</li>`)}
          ${rep.score.criticals.length > 0 && html`<li class="bad-text">Criticals: ${rep.score.criticals.length} (−${CRITICAL_POINTS * rep.score.criticals.length})</li>`}</ul>
      </div>
      ${rep.problems.length > 0 &&
      html`<h2>To fix</h2><ul class="actions">${rep.problems.map((p) => html`<li class="${p.priority && 'bad-text'}">${p.title}${p.note && html` <span class="note">${p.note}</span>`} ${photoThumbs(photos.get(p.key))}</li>`)}</ul>`}
      ${visit.notes_store && html`<h2>Notes for the store</h2><p style="white-space:pre-wrap">${visit.notes_store}</p>`}
      ${isDmUser(req.user) && visit.notes_private && html`<h2>Private notes</h2><p style="white-space:pre-wrap">${visit.notes_private}</p>`}
      ${visit.kind === 'dm' && isDmUser(req.user) &&
      html`<h2>Send the report</h2>
        <p>${to ? html`Opens your email app with the report to <strong>${to}</strong>${cc && html`, copied to <strong>${cc}</strong>`}. Check it, then press send.` : html`Add the store’s email on the Stores page to address it automatically.`}</p>
        <p><a class="button" href="${mailto}">Open report in email</a></p>
        <div class="post"><div class="post-head"><strong>Report text</strong> <button type="button" class="secondary small" data-copy>Copy</button></div>
          <textarea readonly rows="16">${rep.text}</textarea></div>
        <script src="${asset('/copy.js')}"></script>`}`;
    return layout(req, { title: `Visit ${store.number}`, body });
  }

  r.get('/:id', (req, res) => {
    const visit = loadVisit(req, res);
    if (!visit) return;
    if (visit.status === 'draft') {
      if (visit.user_id !== req.user.id) return res.send(layout(req, { title: 'Visit', body: html`<p>${userName(visit.user_id)} is still working on this visit.</p>` }));
      return res.send(editPage(req, visit));
    }
    res.send(reportPage(req, visit));
  });

  r.post('/:id', uploadMw, (req, res) => {
    const visit = loadVisit(req, res);
    if (!visit) return;
    if (visit.status !== 'draft' || visit.user_id !== req.user.id) return res.status(403).send('This visit can’t be changed.');
    const followups = visit.kind === 'dm' ? actionItems(db, visit.store_id).filter((a) => a.visit_id !== visit.id) : [];
    saveAnswers(db, visit, req.body, followups);
    const skipped = savePhotos(req, visit);
    const fresh = db.prepare('SELECT * FROM visits WHERE id = ?').get(visit.id);
    if (req.body.action === 'finish') {
      const problems = finishProblems(fresh, answersFor(db, visit.id), photosFor(db, visit.id), followups);
      if (problems.length) return res.status(400).send(editPage(req, fresh, { problems }));
      finishVisit(db, fresh, followups);
      return res.redirect(`/visits/${visit.id}`);
    }
    res.send(editPage(req, fresh, { flash: { type: skipped ? 'warn' : 'ok', text: skipped ? `Saved. ${skipped} file${skipped === 1 ? ' wasn’t a photo' : 's weren’t photos'} and ${skipped === 1 ? 'was' : 'were'} skipped.` : 'Saved.' } }));
  });

  r.post('/:id/delete', (req, res) => {
    const visit = loadVisit(req, res);
    if (!visit) return;
    if (visit.status !== 'draft' || visit.user_id !== req.user.id) return res.status(403).send('Only your own drafts can be deleted.');
    db.prepare('DELETE FROM visits WHERE id = ?').run(visit.id);
    res.redirect('/visits');
  });

  return r;
}
