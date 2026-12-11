import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseOaForm, formProblems, starsFor, scoreVisit } from '../src/forms/oa.js';
import { IOWA_ITEMS } from '../src/forms/iowa.js';
import { dueList, formFor, defaultQuickKeys } from '../src/visits.js';
import { addDays, today } from '../src/calendar.js';
import { startApp, Client, OWNER, tempPasswordFrom } from './helpers.js';

// A made-up form in the same layout as the real one. The real OA form is never in the repo.
const FORM = `# Test form
Scoring notes that are ignored.

## Critical Operations Elements (each -10)
Safety
- Made-up critical one
Product
- Made-up critical two

## Product (12)
- Test pizzas: 8 (Pizza #1-#2; Great = 4, Remake = 0)
- Dough ready: 4

## Clean (8)
- Floors clean: 1-3
- Sinks stocked: 5

## Also on the form
Header: store, date.

## Test DM checklist
Check the ovens; check the labels.
`;

test('the form layout is read into scored sections, criticals and DM focus points', () => {
  const f = parseOaForm(FORM);
  assert.equal(f.total, 20);
  assert.deepEqual(f.sections.map((s) => [s.title, s.points]), [['Product', 12], ['Clean', 8]]);
  assert.deepEqual(f.sections[0].items.map((i) => [i.label, i.max, i.kind]), [['Pizza #1', 4, 'great'], ['Pizza #2', 4, 'great'], ['Dough ready', 4, 'yesno']]);
  assert.deepEqual(f.sections[1].items[0], { key: 's2i1', label: 'Floors clean', max: 3, kind: 'range', min: 1 });
  assert.deepEqual(f.criticals.map((c) => [c.group, c.label]), [['Safety', 'Made-up critical one'], ['Product', 'Made-up critical two']]);
  assert.deepEqual(f.focus.map((x) => x.label), ['Check the ovens', 'Check the labels']);
  assert.deepEqual(formProblems(f), []);
  assert.match(formProblems(parseOaForm(FORM.replace('## Clean (8)', '## Clean (9)')))[0], /add up to 8 points/);
  assert.match(formProblems(parseOaForm('nothing'))[0], /No scored sections/);
});

test('stars follow the OA bands and each critical takes off 10', () => {
  assert.deepEqual([90, 89, 80, 79, 70, 69, 60, 59, 50, 49].map(starsFor), [5, 4, 4, 3, 3, 2, 2, 1, 1, 0]);
  const f = parseOaForm(FORM);
  const answers = new Map([['s1i1', { value: '4' }], ['s1i2', { value: '0' }], ['s1i3', { value: '4' }], ['s2i1', { value: '2' }], ['s2i2', { value: '5' }], ['c1', { value: 'found' }]]);
  const s = scoreVisit(f, answers);
  assert.equal(s.raw, 15);
  assert.equal(s.score, 5);
  assert.equal(s.criticals.length, 1);
  assert.deepEqual(s.short.map((i) => i.label), ['Pizza #2', 'Floors clean']);
  assert.equal(s.unanswered.length, 0);
});

test('Iowa food safety items are tagged Priority, Priority Foundation or Core', () => {
  assert.equal(IOWA_ITEMS.length, 36);
  assert.ok(IOWA_ITEMS.every((i) => ['P', 'Pf', 'C'].includes(i.level)));
  assert.ok(IOWA_ITEMS.some((i) => /41°F/.test(i.label) && i.level === 'P'));
});

// ---- End to end
let ctx;
beforeEach(async () => (ctx = await startApp()));
afterEach(() => ctx.close());

const PHOTO = new Blob([Buffer.from('/9j/4AAQSkZJRgABAQ==', 'base64')], { type: 'image/jpeg' });

async function multipart(client, path, fields = {}, files = {}) {
  const csrf = await client.csrf();
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  for (const [k, blob] of Object.entries(files)) form.append(k, blob, `${k}.jpg`);
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${ctx.base}${path}${sep}_csrf=${encodeURIComponent(csrf)}`, { method: 'POST', body: form, headers: { cookie: client.cookie }, redirect: 'manual' });
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}

const storeId = (n) => ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(n).id;
const allIowa = (value = 'pass') => Object.fromEntries(IOWA_ITEMS.map((i) => [`v_${i.key}`, value]));
const fullMarks = { v_s1i1: 4, v_s1i2: 4, v_s1i3: 4, v_s2i1: 3, v_s2i2: 5 };

async function ownerWithForm() {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const saved = await multipart(owner, '/visits/form', { oa: FORM });
  assert.equal(saved.location, '/visits/form?msg=saved');
  await owner.post('/visits/settings', { cc: 'office@example.com' });
  await owner.post(`/admin/stores/${storeId('1712')}`, { town: 'Adel', area: 'Iowa', email: 'store1712@example.com', active: 'on' });
  return owner;
}

async function startVisit(client, store, kind = 'dm') {
  const res = await client.post('/visits/new', { store: storeId(store), kind });
  assert.match(res.location || '', /^\/visits\/\d+$/, res.text);
  return res.location;
}

async function makeGm(owner) {
  const made = await owner.post('/admin/users', { login: 'gm1712@example.com', name: 'Adel GM', role: 'gm', stores: String(storeId('1712')) });
  const temp = tempPasswordFrom(made.text);
  const gm = new Client(ctx.base);
  await gm.login('gm1712@example.com', temp);
  await gm.post('/account/password', { current: temp, next: 'gm-password-123', confirm: 'gm-password-123' });
  return gm;
}

test('visits need the OA form, and only the owner can set it', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  assert.match((await owner.get('/visits')).text, /Add the OA form/);
  const bad = await multipart(owner, '/visits/form', { oa: '## Product (5)\n- Thing: 4' });
  assert.equal(bad.status, 400);
  await ownerWithForm();
  const gm = await makeGm(owner);
  assert.equal((await gm.get('/visits/form')).status, 403);
  assert.equal((await multipart(gm, '/visits/form', { oa: FORM })).status, 403);
});

test('a DM visit is scored, needs notes and photos for short items, and makes action items', async () => {
  const owner = await ownerWithForm();
  const url = await startVisit(owner, '1712');
  assert.match((await owner.get(url)).text, /Iowa food safety/);

  // Pizza #2 remade, a Priority food safety fail, and a critical, at first without notes or photos.
  const answers = { ...fullMarks, v_s1i2: 0, ...allIowa(), v_ia7: 'fail', v_c1: 'found', v_f1: 'work', notes_store: 'Nice work on the lobby.', notes_private: 'GM seemed tired.', manager: 'Sam' };
  const blocked = await multipart(owner, url, { ...answers, action: 'finish' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.text, /Pizza #2 \(0 of 4\) needs a note and a photo/);
  assert.match(blocked.text, /DM focus: Check the ovens needs a note/);

  const done = await multipart(
    owner,
    url,
    { ...answers, n_s1i2: 'Cheese to the edge', n_ia7: 'Cold rail at 46°F', n_c1: 'Expired sauce', n_f1: 'Oven at 450', action: 'finish' },
    { p_s1i2: PHOTO, p_ia7: PHOTO, p_c1: PHOTO },
  );
  assert.equal(done.location, url, done.text.slice(0, 500));

  const visit = ctx.db.prepare('SELECT * FROM visits').get();
  assert.equal(visit.status, 'done');
  assert.equal(visit.score, 6); // 20 - 4 for the remake - 10 for the critical
  assert.equal(visit.stars, 0);
  const items = ctx.db.prepare('SELECT section, priority FROM action_items ORDER BY id').all().map((r) => `${r.section}:${r.priority}`);
  assert.deepEqual(items, ['oa:0', 'critical:1', 'iowa:1', 'focus:0']);

  const report = await owner.get(url);
  assert.match(report.text, /Priority food safety issues/);
  assert.ok(report.text.indexOf('Priority food safety issues') < report.text.indexOf('of 20'), 'priority fails come first');
  assert.match(report.text, /mailto:store1712%40example\.com\?cc=office%40example\.com&amp;subject=/);
  assert.match(report.text, /GM seemed tired/);
  const photo = ctx.db.prepare('SELECT id FROM photos LIMIT 1').get();
  assert.equal((await fetch(`${ctx.base}/visits/photos/${photo.id}`, { headers: { cookie: owner.cookie } })).headers.get('content-type'), 'image/jpeg');

  // The GM sees the report without the private notes, and can't change it.
  const gm = await makeGm(owner);
  const gmView = await gm.get(url);
  assert.match(gmView.text, /Nice work on the lobby/);
  assert.doesNotMatch(gmView.text, /GM seemed tired/);
  assert.equal((await multipart(gm, url, { action: 'save' })).status, 403);
});

test('the GM marks items fixed, and they close only when the DM confirms on the next visit', async () => {
  const owner = await ownerWithForm();
  const url = await startVisit(owner, '1712');
  await multipart(owner, url, { ...fullMarks, v_s2i2: 0, n_s2i2: 'No soap', ...allIowa(), action: 'finish' }, { p_s2i2: PHOTO });
  const item = ctx.db.prepare('SELECT * FROM action_items').get();
  assert.equal(item.status, 'open');

  const gm = await makeGm(owner);
  assert.equal((await multipart(gm, `/visits/actions/${item.id}/fixed`, { note: 'Restocked' })).status, 400, 'a photo is required');
  assert.equal((await multipart(gm, `/visits/actions/${item.id}/fixed`, { note: 'Restocked' }, { photo: PHOTO })).location, '/visits');
  assert.equal(ctx.db.prepare('SELECT status FROM action_items').get().status, 'fixed');

  const next = await startVisit(owner, '1712');
  const page = await owner.get(next);
  assert.match(page.text, /Store marked it fixed: Restocked/);
  const blocked = await multipart(owner, next, { ...fullMarks, ...allIowa(), action: 'finish' });
  assert.match(blocked.text, /Check off each action item/);
  await multipart(owner, next, { ...fullMarks, ...allIowa(), [`v_fu${item.id}`]: 'fixed', action: 'finish' });
  const closed = ctx.db.prepare('SELECT * FROM action_items WHERE id = ?').get(item.id);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.closed_visit_id, Number(next.split('/').pop()));
});

test('GMs run self OAs kept apart from DM visits, and only DMs start DM visits', async () => {
  const owner = await ownerWithForm();
  const gm = await makeGm(owner);
  assert.equal((await gm.post('/visits/new', { store: storeId('1712'), kind: 'dm' })).status, 403);
  assert.equal((await gm.post('/visits/new', { store: storeId('1731'), kind: 'self' })).status, 403);
  const url = await startVisit(gm, '1712', 'self');
  assert.doesNotMatch((await gm.get(url)).text, /Private notes/);
  await multipart(gm, url, { ...fullMarks, v_s2i1: 1, n_s2i1: 'Mop', ...allIowa(), action: 'finish' }, { p_s2i1: PHOTO });
  const self = ctx.db.prepare("SELECT * FROM visits WHERE kind = 'self'").get();
  assert.equal(self.score, 18);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM action_items').get().n, 0, 'self OAs make no action items');
  // A self OA doesn't count as the DM visit.
  const due = dueList(ctx.db, [{ id: storeId('1712') }], today());
  assert.equal(due[0].state, 'overdue');
  assert.equal(due[0].lastDate, null);
});

test('each store is due a DM visit 7 days after the last one', async () => {
  const id = storeId('1712');
  const form = JSON.stringify({ oa: parseOaForm(FORM), iowa: [] });
  const add = (date) => ctx.db.prepare("INSERT INTO visits (store_id, kind, status, visit_date, form) VALUES (?, 'dm', 'done', ?, ?)").run(id, date, form);
  add('2026-12-01');
  const at = (d) => dueList(ctx.db, [{ id }], d)[0];
  assert.equal(at('2026-12-07').state, 'ok');
  assert.equal(at('2026-12-08').state, 'due');
  assert.equal(at('2026-12-09').state, 'overdue');
  assert.equal(at('2026-12-09').daysLeft, -1);
  add('2026-12-09');
  assert.equal(at('2026-12-09').due, '2026-12-16');

  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const home = await owner.get('/metrics');
  assert.match(home.text, /Store visits due: .*1717 Carroll \(never visited\)/);
  assert.equal(addDays('2026-12-09', 7), '2026-12-16');
});

test('a food safety visit works without the OA form and scores the share that passed', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const page = await owner.get('/visits');
  assert.match(page.text, /<option value="fse"/);
  assert.doesNotMatch(page.text, /<option value="full"/, 'full and quick wait for the OA form');
  const res = await owner.post('/visits/new', { store: storeId('1712'), kind: 'dm', type: 'fse' });
  const url = res.location;
  const edit = await owner.get(url);
  assert.match(edit.text, /Food safety check/);
  assert.doesNotMatch(edit.text, /Critical operations elements/);
  // 35 pass, 1 Core fail (with a note and photo), so 35 of 36 = 97%.
  const core = IOWA_ITEMS.find((i) => i.level === 'C');
  const done = await multipart(owner, url, { ...allIowa(), [`v_${core.key}`]: 'fail', [`n_${core.key}`]: 'Mop sink dirty', action: 'finish' }, { [`p_${core.key}`]: PHOTO });
  assert.equal(done.status, 302, done.text);
  const v = ctx.db.prepare('SELECT type, score, stars, status FROM visits WHERE id = ?').get(Number(url.split('/').pop()));
  assert.deepEqual({ ...v }, { type: 'fse', score: 97, stars: null, status: 'done' });
  const report = await owner.get(url);
  assert.match(report.text, /97%/);
  assert.match(report.text, /35 of 36 checked items passed/);
  assert.match((await owner.get('/visits')).text, /Food safety check<\/td>[\s\S]*97% passed/);
  // It counts as the store's visit.
  assert.equal(dueList(ctx.db, [{ id: storeId('1712') }], today()).find(Boolean).lastDate, today());
});

test('a quick visit scores the key items as a percent, and the owner can pick its items', async () => {
  const owner = await ownerWithForm();
  const form = formFor(ctx.db, 'quick');
  assert.deepEqual(defaultQuickKeys(parseOaForm(FORM)), ['s1i1', 's1i2', 's2i2']);
  assert.equal(form.oa.total, 13);
  assert.equal(form.oa.criticals.length, 2);
  assert.equal(form.oa.focus.length, 0);
  assert.ok(form.iowa.flatMap((s) => s.items).every((i) => i.level === 'P'));

  const res = await owner.post('/visits/new', { store: storeId('1712'), kind: 'dm', type: 'quick' });
  const url = res.location;
  const edit = await owner.get(url);
  assert.match(edit.text, /Quick DM visit/);
  assert.match(edit.text, /Priority items only/);
  assert.doesNotMatch(edit.text, /Dough ready/);
  const priority = Object.fromEntries(IOWA_ITEMS.filter((i) => i.level === 'P').map((i) => [`v_${i.key}`, 'pass']));
  const done = await multipart(owner, url, { v_s1i1: 4, v_s1i2: 4, v_s2i2: 5, ...priority, action: 'finish' });
  assert.equal(done.status, 302, done.text);
  const v = ctx.db.prepare('SELECT type, score, stars FROM visits WHERE id = ?').get(Number(url.split('/').pop()));
  assert.deepEqual({ ...v }, { type: 'quick', score: 100, stars: null });
  assert.match((await owner.get(url)).text, /13 of 13 pts/);

  // A full OA can still start for the same store, and the owner can change the quick items.
  const full = await owner.post('/visits/new', { store: storeId('1712'), kind: 'dm', type: 'full' });
  assert.notEqual(full.location, url);
  assert.match((await owner.get('/visits/form')).text, /Quick visit items/);
  await owner.post('/visits/quick', { item: ['s1i3', 's2i1'] });
  assert.equal(formFor(ctx.db, 'quick').oa.total, 7);
  await owner.post('/visits/quick', { reset: '1' });
  assert.equal(formFor(ctx.db, 'quick').oa.total, 13);
});
