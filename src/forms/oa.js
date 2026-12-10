// The OA (Operations Assessment) form is Domino's material, confidential to the franchise.
// It is never kept in this code. The owner pastes or uploads it on the Visit form page, in the
// Markdown layout below, and the app reads it from there:
//
//   ## Critical Operations Elements (each -10)
//   Group name
//   - Critical item
//   ## Section name (points)
//   - Item: 2              (yes or no, 2 points)
//   - Item: 1-3            (0 to 3 points)
//   - Pizzas: 28 (Pizza #1-#4, Cut Test; Great = 4, Remake = 0)   (one great-or-remake item per name)
//   ## ... DM checklist ...
//   One item; another item; ...   (unscored DM focus points)
//
// Every visit keeps a copy of the form it used, so changing the form later doesn't change old visits.

export const CRITICAL_POINTS = 10;

// Star rating from the 2026 OA: 90+ is 5 stars; under 70 fails.
export function starsFor(score) {
  if (score >= 90) return 5;
  if (score >= 80) return 4;
  if (score >= 70) return 3;
  if (score >= 60) return 2;
  if (score >= 50) return 1;
  return 0;
}
export const passes = (score) => score >= 70;

// "Pizza #1-#4, Cut Test, Pizza #6, #7" -> Pizza #1 ... Pizza #4, Cut Test, Pizza #6, Pizza #7
function expandNames(list) {
  const out = [];
  let prefix = '';
  for (const raw of list.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(.*?)#(\d+)(?:\s*-\s*#?(\d+))?$/);
    if (!m) {
      out.push(raw);
      continue;
    }
    if (m[1].trim()) prefix = m[1].trim();
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    for (let n = from; n <= to; n++) out.push(`${prefix} #${n}`.trim());
  }
  return out;
}

export function parseOaForm(md) {
  const form = { sections: [], criticals: [], focus: [] };
  let mode = null;
  let section = null;
  let group = '';
  for (const rawLine of String(md || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = line.match(/^#{2,3}\s+(.*)$/);
    if (heading) {
      const title = heading[1].trim();
      if (/critical/i.test(title)) mode = 'critical';
      else if (/checklist|focus/i.test(title)) mode = 'focus';
      else {
        const pts = title.match(/^(.*?)\s*\((\d+)\)\s*$/);
        if (pts) {
          mode = 'section';
          section = { key: `s${form.sections.length + 1}`, title: pts[1].trim(), points: Number(pts[2]), items: [] };
          form.sections.push(section);
        } else mode = null;
      }
      group = '';
      continue;
    }
    if (line.startsWith('#')) continue;
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (mode === 'critical') {
      if (bullet) form.criticals.push({ key: `c${form.criticals.length + 1}`, group, label: bullet[1].trim() });
      else group = line;
    } else if (mode === 'focus') {
      for (const part of (bullet ? bullet[1] : line).split(';').map((s) => s.trim().replace(/\.$/, '')).filter(Boolean)) {
        form.focus.push({ key: `f${form.focus.length + 1}`, label: part[0].toUpperCase() + part.slice(1) });
      }
    } else if (mode === 'section' && bullet) {
      const item = bullet[1].match(/^(.*):\s*(\d+)(?:\s*-\s*(\d+))?\s*(?:\((.*)\))?\s*$/);
      if (!item) continue;
      const [, label, a, b, extra] = item;
      const great = extra && extra.match(/^(.*);\s*Great\s*=\s*(\d+)/i);
      if (great) {
        const each = Number(great[2]);
        for (const name of expandNames(great[1])) {
          section.items.push({ key: `${section.key}i${section.items.length + 1}`, label: name, max: each, kind: 'great', group: label.trim() });
        }
      } else {
        const max = Number(b ?? a);
        section.items.push({ key: `${section.key}i${section.items.length + 1}`, label: label.trim(), max, kind: b ? 'range' : 'yesno', min: b ? Number(a) : 0 });
      }
    }
  }
  form.total = form.sections.reduce((t, s) => t + s.items.reduce((u, i) => u + i.max, 0), 0);
  return form;
}

// Problems that make a form unusable, shown to the owner when they save it.
export function formProblems(form) {
  const problems = [];
  if (!form.sections.length) problems.push('No scored sections found. Section headings need their points, like "## Product (37)".');
  for (const s of form.sections) {
    const sum = s.items.reduce((t, i) => t + i.max, 0);
    if (sum !== s.points) problems.push(`${s.title}: the items add up to ${sum} points, but the heading says ${s.points}.`);
  }
  return problems;
}

// The choices for one scored item: [value, label].
export function choicesFor(item) {
  if (item.kind === 'great') return [[item.max, `Great (${item.max})`], [0, 'Remake (0)']];
  if (item.kind === 'range') {
    const out = [];
    for (let v = item.max; v >= 0; v--) out.push([v, String(v)]);
    return out;
  }
  return [[item.max, `Yes (${item.max})`], [0, 'No (0)']];
}

// answers: Map of item key -> { value, note }. Unanswered items count as 0 and are listed.
export function scoreVisit(form, answers) {
  const sections = form.sections.map((s) => {
    const got = s.items.reduce((t, i) => t + (Number(answers.get(i.key)?.value) || 0), 0);
    return { key: s.key, title: s.title, points: s.points, got };
  });
  const criticals = form.criticals.filter((c) => answers.get(c.key)?.value === 'found');
  const raw = sections.reduce((t, s) => t + s.got, 0);
  const score = Math.max(0, raw - CRITICAL_POINTS * criticals.length);
  const unanswered = form.sections.flatMap((s) => s.items).filter((i) => !answers.has(i.key) || answers.get(i.key).value === '');
  const short = form.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s.title }))).filter((i) => {
    const v = answers.get(i.key)?.value;
    return v !== undefined && v !== '' && Number(v) < i.max;
  });
  return { sections, raw, criticals, score, stars: starsFor(score), passed: passes(score), total: form.total, unanswered, short };
}
