import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { periodFor, periodRange, weekFor, rangeFor, shiftRange, today } from '../src/calendar.js';
import { parseKeysRows, parseKeysFile, datesFromText, weeksIn } from '../src/reports.js';
import { pickRows, combine, goalStatus, goalTone, formatValue } from '../src/metrics.js';
import { summaryRows, costsRows, toXlsx } from './fixtures.js';
import { startApp, Client, OWNER } from './helpers.js';

test('period calendar matches the business year', () => {
  assert.deepEqual(periodRange(2026, 10), { year: 2026, period: 10, start: '2026-09-07', end: '2026-10-04' });
  assert.deepEqual(periodRange(2026, 13), { year: 2026, period: 13, start: '2026-11-30', end: '2027-01-03' });
  assert.deepEqual(periodRange(2027, 1), { year: 2027, period: 1, start: '2027-01-04', end: '2027-01-31' });
  assert.equal(periodFor('2027-01-03').period, 13);
  assert.equal(periodFor('2027-01-03').year, 2026);
  assert.equal(periodFor('2027-01-04').period, 1);
  assert.equal(periodFor('2026-12-09').period, 13);
  assert.equal(periodRange(2028, 1).start, '2028-01-03');
  assert.deepEqual(weekFor('2026-12-09'), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(rangeFor('day', '2026-12-05'), { start: '2026-12-05', end: '2026-12-05' });
  assert.equal(shiftRange('period', '2026-12-09', -1), '2026-11-29');
  assert.equal(shiftRange('week', '2026-12-09', 1), '2026-12-14');
  assert.equal(today('America/Chicago', new Date('2026-12-10T03:00:00Z')), '2026-12-09');
});

test('report dates come from the title, or else the file name', () => {
  assert.deepEqual(datesFromText('Custom (12/5/2026)'), { start: '2026-12-05', end: '2026-12-05' });
  assert.deepEqual(datesFromText('Custom (11/18/2026 - 11/19/2026)'), { start: '2026-11-18', end: '2026-11-19' });
  assert.deepEqual(datesFromText('Keys Summary - Iowa (Grouped)(2026-11-02 - 2026-11-29).xlsx'), { start: '2026-11-02', end: '2026-11-29' });
  assert.deepEqual(datesFromText('Keys Costs - All Stores Grouped2026-10-05 - 2026-10-11.xlsx'), { start: '2026-10-05', end: '2026-10-11' });
  assert.equal(weeksIn('2026-11-18', '2026-11-19'), 1);
  assert.equal(weeksIn('2026-11-02', '2026-11-29'), 4);
});

test('reads store rows from a Keys Summary and skips group and total rows', () => {
  const parsed = parseKeysRows(
    summaryRows('2026-12-05', '2026-12-05', [
      { number: '1712', sales: 2844.72, pcya: -0.13, orders: 111, otd: 17.3 },
      { number: '6101', sales: 5000, orders: 200 },
    ]),
  );
  assert.equal(parsed.report, 'summary');
  assert.equal(parsed.start, '2026-12-05');
  assert.deepEqual(parsed.stores.map((s) => s.number), ['1712', '6101']);
  assert.equal(parsed.stores[0].data.sales, 2844.72);
  assert.equal(parsed.stores[0].data.otd, 17.3);
  assert.equal(parsed.stores[0].data.last_oa, 1);
});

test('Keys Costs sales are worked out from the weekly average', () => {
  const parsed = parseKeysRows(costsRows('2026-11-02', '2026-11-29', [{ number: '1712', sales_avg: 14000, splh: 55 }]));
  assert.equal(parsed.report, 'costs');
  assert.equal(parsed.stores[0].data.sales, 56000);
  const summary = parseKeysRows(summaryRows('2026-11-02', '2026-11-29', [{ number: '1712', sales: 58600, orders: 577.5 }]));
  assert.equal(summary.stores[0].data.orders, 2310, 'Order Count is a weekly average in multi-week reports');
  assert.equal(parsed.stores[0].data.splh, 55);
});

test('unreadable or unknown files get a clear error', async () => {
  assert.match(parseKeysRows([['Hello']], 'notes.xlsx').error, /Keys Summary or Keys Costs/);
  assert.match((await parseKeysFile(Buffer.from('not a zip'), 'x.xlsx')).error, /couldn’t be opened/);
  const xlsx = await toXlsx(summaryRows('2026-12-05', '2026-12-05', [{ number: '1712', sales: 100 }]));
  assert.equal((await parseKeysFile(xlsx, 'a.xlsx')).stores.length, 1);
});

test('a full-week report wins over single days, and uncovered days are missing', () => {
  const rows = [
    { id: 1, start_date: '2026-11-30', end_date: '2026-11-30' },
    { id: 2, start_date: '2026-11-30', end_date: '2026-12-06' },
    { id: 3, start_date: '2026-12-07', end_date: '2026-12-07' },
  ];
  assert.deepEqual(pickRows(rows, '2026-11-30', '2026-12-06').picked.map((r) => r.id), [2]);
  const day = pickRows(rows, '2026-12-07', '2026-12-13');
  assert.deepEqual(day.picked.map((r) => r.id), [3]);
  assert.equal(day.missingDays.length, 6);
});

test('combining days adds sales and weights rates by sales or orders', () => {
  const s = (sales, orders, pcya, otd, food_var) => ({ data: { sales, orders, pcya, orders_pcya: 0, otd, food_var } });
  const c = (sales, splh) => ({ data: { sales, splh } });
  const out = combine([s(1000, 50, 0.25, 10, 0.01), s(3000, 150, 0, 20, -0.01)], [c(1000, 50), c(3000, 60)]);
  assert.equal(out.sales, 4000);
  assert.equal(out.orders, 200);
  // Last year: 800 + 3000 = 3800, so PCYA is 4000 / 3800 - 1.
  assert.ok(Math.abs(out.pcya - (4000 / 3800 - 1)) < 1e-9);
  assert.equal(out.otd, (10 * 50 + 20 * 150) / 200);
  assert.ok(Math.abs(out.food_var - -0.005) < 1e-12);
  // Hours: 20 + 50 = 70, so SPLH is 4000 / 70.
  assert.ok(Math.abs(out.splh - 4000 / 70) < 1e-9);
});

test('green and red follow each goal’s direction', () => {
  assert.equal(goalStatus('otd', 15.9, 16), 'good');
  assert.equal(goalStatus('otd', 16, 16), 'bad');
  assert.equal(goalStatus('splh', 51, 51), 'good');
  assert.equal(goalStatus('splh', 50.99, 51), 'bad');
  assert.equal(goalStatus('food_var', -0.008, 0.008), 'good');
  assert.equal(goalStatus('food_var', 0.0081, 0.008), 'bad');
  assert.equal(goalStatus('sales', 100, undefined), null);
  assert.equal(formatValue('pct', -0.132), '−13.2%');
  assert.equal(formatValue('pts', 0.0016), '+0.16');
  assert.equal(formatValue('money', 2844.72), '$2,845');
});

// End to end: upload files, then read the metrics table.
let ctx;
beforeEach(async () => {
  ctx = await startApp();
});
afterEach(() => ctx.close());

async function uploadFiles(client, files) {
  const form = new FormData();
  for (const [name, buf] of files) form.append('files', new Blob([buf]), name);
  const csrf = await client.csrf();
  const res = await fetch(`${ctx.base}/upload?_csrf=${csrf}`, { method: 'POST', body: form, headers: { cookie: client.cookie } });
  return { status: res.status, text: await res.text() };
}

test('uploading keeps only the app’s stores and fills in the metrics table', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const stores = [
    { number: '1712', sales: 3000, orders: 120, otd: 17.3, extremes_pct: 0.09, splh: 57.8, food_var: 0.002 },
    { number: '1785', sales: 2500, orders: 100, otd: 14, extremes_pct: 0.05, splh: 45, food_var: -0.012 },
    { number: '6101', sales: 9000, orders: 400, splh: 70 },
  ];
  const res = await uploadFiles(owner, [
    ['Keys Summary - All Stores (Grouped) (2026-12-05).xlsx', await toXlsx(summaryRows('2026-12-05', '2026-12-05', stores))],
    ['Keys Costs - All Stores (Grouped) (2026-12-05).xlsx', await toXlsx(costsRows('2026-12-05', '2026-12-05', stores))],
    ['notes.xlsx', await toXlsx([['nothing here']])],
  ]);
  assert.equal(res.status, 200);
  assert.match(res.text, /Saved 2 stores/);
  assert.match(res.text, /notes\.xlsx<\/strong>: This doesn’t look like/);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM report_rows').get().n, 4);

  const page = (await owner.get('/metrics?view=day&date=2026-12-05')).text;
  assert.match(page, /\$3,000/);
  assert.doesNotMatch(page, /\$9,000/, 'non-app stores are skipped');
  // 1712 misses OTD (17.3 vs under 16) and Extremes, but makes SPLH ($57.80 vs $51).
  assert.match(page, /class="num bad" title="Goal: under 16.0">17.3</);
  assert.match(page, /class="num good" title="Goal: \$51.00 or more">\$57.80</);
  // 1785 misses Food Variance (−1.20 vs ±0.8) and SPLH ($45 vs $49).
  assert.match(page, /class="num bad" title="Goal: within ±0.8 pts">−1.20</);
  // Stores with no upload that day say so.
  assert.match(page, /1717<\/a> <span class="muted">Carroll<\/span>\s*<div class="note bad-text">missing/);

  // Re-uploading the same day replaces it instead of doubling it.
  await uploadFiles(owner, [['again.xlsx', await toXlsx(summaryRows('2026-12-05', '2026-12-05', [{ number: '1712', sales: 3100 }]))]]);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM report_rows WHERE report = 'summary'").get().n, 2);
  assert.match((await owner.get('/metrics?view=day&date=2026-12-05')).text, /\$3,100/);

  // The week view adds the uploaded day and notes the missing ones.
  assert.match((await owner.get('/metrics?view=week&date=2026-12-05')).text, /missing 6 of 7 days/);
});

test('only the owner can upload or change goals; goals change green and red', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const id = (n) => ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(n).id;

  const form = await owner.get('/admin/goals');
  assert.match(form.text, new RegExp(`name="g_${id('1785')}_splh" value="49"`));
  assert.match(form.text, /name="g_0_extremes_pct" value="7.5"/);

  const save = await owner.post('/admin/goals', { g_0_otd: '20', [`g_${id('1712')}_splh`]: '$60' });
  assert.equal(save.location, '/admin/goals?msg=saved');
  const goals = ctx.db.prepare('SELECT store_id, metric, value FROM goals ORDER BY metric').all().map((g) => ({ ...g }));
  assert.deepEqual(goals, [{ store_id: 0, metric: 'otd', value: 20 }, { store_id: id('1712'), metric: 'splh', value: 60 }]);

  ctx.db.prepare("INSERT INTO users (login, name, role, password_hash) VALUES ('dm', 'DM', 'dm', 'x')").run();
  const dmId = ctx.db.prepare("SELECT id FROM users WHERE login = 'dm'").get().id;
  const { createSession } = await import('../src/auth.js');
  const dm = new Client(ctx.base);
  dm.cookie = `pp_session=${createSession(ctx.db, dmId).token}`;
  assert.equal((await dm.get('/upload')).status, 403);
  assert.equal((await dm.get('/admin/goals')).status, 403);
  assert.equal((await dm.get('/metrics')).status, 200);
});

test('a GM sees their own store’s numbers and only its rank among the others', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const stores = [
    { number: '1712', sales: 3000, orders: 120, otd: 15, extremes_pct: 0.05, splh: 60, food_var: 0.002 },
    { number: '1717', sales: 4000, orders: 150, otd: 18, extremes_pct: 0.03, splh: 55, food_var: -0.001 },
    { number: '1731', sales: 3500, orders: 130, otd: 14, extremes_pct: 0.09, splh: 50, food_var: 0.01 },
  ];
  await uploadFiles(owner, [
    ['s.xlsx', await toXlsx(summaryRows('2026-12-05', '2026-12-05', stores))],
    ['c.xlsx', await toXlsx(costsRows('2026-12-05', '2026-12-05', stores))],
  ]);
  const id = (n) => ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(n).id;
  ctx.db.prepare("INSERT INTO users (login, name, role, password_hash) VALUES ('gm', 'GM', 'gm', 'x')").run();
  const gmId = ctx.db.prepare("SELECT id FROM users WHERE login = 'gm'").get().id;
  ctx.db.prepare('INSERT INTO user_stores (user_id, store_id) VALUES (?, ?)').run(gmId, id('1712'));
  const { createSession } = await import('../src/auth.js');
  const gm = new Client(ctx.base);
  gm.cookie = `pp_session=${createSession(ctx.db, gmId).token}`;
  const page = (await gm.get('/metrics?view=day&date=2026-12-05')).text;
  assert.doesNotMatch(page, /\$4,000|\$3,500/, 'other stores’ numbers stay hidden');
  assert.match(page, /<strong>SPLH<\/strong> #1 of 3/);
  assert.match(page, /<strong>Food Var<\/strong> #2 of 3/);
  assert.match(page, /<strong>Extremes<\/strong> #2 of 3/);
  assert.match(page, /<strong>OTD<\/strong> #2 of 3/);
  assert.doesNotMatch((await owner.get('/metrics?view=day&date=2026-12-05')).text, /Where 1712 ranks/);
});

test('amber means a miss of 5% of the goal or less', () => {
  assert.equal(goalTone('splh', 50, 51), 'near');
  assert.equal(goalTone('splh', 48, 51), 'bad');
  assert.equal(goalTone('splh', 52, 51), 'good');
  assert.equal(goalTone('otd', 16.5, 16), 'near');
  assert.equal(goalTone('otd', 17.5, 16), 'bad');
});

test('home shows a card per store, and the store page shows tiles and next week', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const day = today('America/Chicago');
  const stores = [{ number: '1712', sales: 3000, splh: 55 }, { number: '1785', sales: 2500, splh: 45 }];
  const prev = new Date(`${day}T12:00:00Z`);
  prev.setUTCDate(prev.getUTCDate() - 1);
  const y = prev.toISOString().slice(0, 10);
  await uploadFiles(owner, [
    [`Keys Summary (${y}).xlsx`, await toXlsx(summaryRows(y, y, stores))],
    [`Keys Costs (${y}).xlsx`, await toXlsx(costsRows(y, y, stores))],
  ]);
  assert.equal((await owner.get('/')).location, '/home');
  const home = await owner.get('/home');
  assert.equal(home.status, 200);
  assert.equal((home.text.match(/class="store-card[ "]/g) || []).length, 5);
  assert.match(home.text, /\$3,000/);
  const id = ctx.db.prepare("SELECT id FROM stores WHERE number = '1712'").get().id;
  const page = await owner.get(`/stores/${id}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /class="tile/);
  assert.match(page.text, /Next week/);
  assert.equal((await owner.get('/stores/99999')).status, 404);
});

test('pages link the stylesheet and scripts with a content hash, so a deploy is never hidden by an old cached copy', async () => {
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const home = await owner.get('/home');
  const href = home.text.match(/<link rel="stylesheet" href="(\/app\.css\?v=[0-9a-f]{10})">/)?.[1];
  assert.ok(href, 'stylesheet link has a version');
  const css = await fetch(ctx.base + href);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('cache-control'), /immutable/);
  assert.match(await css.text(), /\.store-card/);
  assert.equal((await fetch(`${ctx.base}/app.css`)).headers.get('cache-control'), 'no-cache');
});
