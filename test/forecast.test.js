import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { forecastDay, buildForecast, totalsFor } from '../src/forecast.js';
import { addDays, eachDay } from '../src/calendar.js';
import { startApp, Client, OWNER } from './helpers.js';

const store = { id: 1, forecast_recent_only: 0 };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

// Daily sales where every Friday sells `friday` and every other day sells `other`.
function salesMap(start, end, { friday = 4000, other = 2000, pcya = 0 } = {}) {
  const m = new Map();
  for (const d of eachDay(start, end)) {
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    m.set(d, { sales: dow === 5 ? friday : other, pcya });
  }
  return m;
}

test('uses the same weekday from the 4 weeks before the week starts', () => {
  const sales = salesMap('2026-11-09', '2026-12-06');
  const fri = forecastDay({ sales, store, date: '2026-12-11', todayDate: '2026-12-09' });
  assert.equal(fri.value, 4000);
  assert.equal(fri.method, 'recent');
  const mon = forecastDay({ sales, store, date: '2026-12-07', todayDate: '2026-12-09' });
  assert.equal(mon.value, 2000);
});

test('sales from inside the week being forecast are never used', () => {
  const sales = salesMap('2026-11-09', '2026-12-06');
  sales.set('2026-12-07', { sales: 99999, pcya: 0 }); // Monday of the forecast week
  assert.equal(forecastDay({ sales, store, date: '2026-12-14', todayDate: '2026-12-16' }).value, 2000 * 3 / 4 + 99999 / 4);
  assert.equal(forecastDay({ sales, store, date: '2026-12-08', todayDate: '2026-12-09' }).value, 2000);
});

test('falls back to all uploaded days when a weekday has under 2 days', () => {
  const sales = new Map([
    ['2026-12-01', { sales: 1000, pcya: 0 }],
    ['2026-12-02', { sales: 3000, pcya: 0 }],
  ]);
  assert.equal(forecastDay({ sales, store, date: '2026-12-07', todayDate: '2026-12-07' }).value, 2000);
  assert.equal(forecastDay({ sales: new Map(), store, date: '2026-12-07', todayDate: '2026-12-07' }), null);
});

test('blends in last year’s sales grown by recent PCYA, except for recent-only stores', () => {
  // Recent sales are 10% above last year.
  const sales = salesMap('2026-11-09', '2026-12-06', { pcya: 0.1 });
  sales.set(addDays('2026-12-11', -364), { sales: 5000, pcya: 0 }); // last year's Friday
  const f = forecastDay({ sales, store, date: '2026-12-11', todayDate: '2026-12-09' });
  assert.equal(f.method, 'recent+pcya');
  close(f.value, (4000 + 5000 * 1.1) / 2);
  const carroll = forecastDay({ sales, store: { ...store, forecast_recent_only: 1 }, date: '2026-12-11', todayDate: '2026-12-09' });
  assert.equal(carroll.value, 4000);
});

test('approved events change the forecast by their percent', () => {
  const sales = salesMap('2026-11-09', '2026-12-06');
  const events = [
    { start_date: '2026-12-11', end_date: '2026-12-12', pct: 0.15, title: 'Homecoming' },
    { start_date: '2026-12-11', end_date: '2026-12-11', pct: -0.05, title: 'Pizza Hut deal' },
  ];
  close(forecastDay({ sales, store, date: '2026-12-11', todayDate: '2026-12-09', events }).value, 4000 * 1.1);
  close(forecastDay({ sales, store, date: '2026-12-12', todayDate: '2026-12-09', events }).value, 2000 * 1.15);
});

test('totals compare only days that have both a forecast and actual sales', () => {
  const t = totalsFor([
    { forecast: 1000, actual: 1100 },
    { forecast: 1000, actual: null },
  ]);
  assert.equal(t.forecast, 2000);
  assert.equal(t.actual, 1100);
  assert.equal(t.comparedDays, 1);
  close(t.diff, 0.1);
});

let ctx;
beforeEach(async () => {
  ctx = await startApp();
});
afterEach(() => ctx.close());

function seedDaily(storeNumber, start, end, sales) {
  const id = ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(storeNumber).id;
  const ins = ctx.db.prepare("INSERT INTO report_rows (store_id, report, start_date, end_date, data) VALUES (?, 'summary', ?, ?, ?)");
  for (const d of eachDay(start, end)) ins.run(id, d, d, JSON.stringify({ sales, pcya: 0, orders: 100 }));
  return id;
}

test('forecast table shows actual sales only for days that are over', () => {
  const id = seedDaily('1712', '2026-11-09', '2026-12-09', 2000);
  const stores = ctx.db.prepare('SELECT * FROM stores WHERE id = ?').all(id);
  const { rows } = buildForecast(ctx.db, stores, { start: '2026-12-07', end: '2026-12-13' }, '2026-12-09');
  assert.deepEqual(rows[0].days.map((d) => d.actual), [2000, 2000, null, null, null, null, null]);
  assert.equal(rows[0].forecast, 14000);
  assert.equal(rows[0].diff, 0);
});

test('the owner adds and approves events; other roles can only look', async () => {
  const id1712 = seedDaily('1712', '2026-11-09', '2026-12-06', 2000);
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const add = await owner.post('/events', { title: 'Adel homecoming', start: '2099-12-11', pct: '20', stores: [id1712] });
  assert.equal(add.location, '/events?msg=added');
  const ev = ctx.db.prepare('SELECT * FROM events').get();
  assert.equal(ev.status, 'approved');
  assert.equal(ev.pct, 0.2);
  assert.equal(ev.end_date, '2099-12-11');

  const bad = await owner.post('/events', { title: 'x', start: '2099-12-11', pct: 'lots', stores: [id1712] });
  assert.equal(bad.status, 400);

  const dismiss = await owner.post(`/events/${ev.id}`, { action: 'dismiss', pct: '-5' });
  assert.equal(dismiss.location, '/events?msg=saved');
  const after = ctx.db.prepare('SELECT status, pct FROM events WHERE id = ?').get(ev.id);
  assert.equal(after.status, 'dismissed');
  assert.equal(after.pct, -0.05);

  const page = await owner.get('/forecast?view=week&date=2026-12-07');
  assert.equal(page.status, 200);
  assert.match(page.text, /\$2,000/);

  ctx.db.prepare("INSERT INTO users (login, name, role, password_hash) VALUES ('gm', 'GM', 'gm', 'x')").run();
  const gmId = ctx.db.prepare("SELECT id FROM users WHERE login = 'gm'").get().id;
  ctx.db.prepare('INSERT INTO user_stores (user_id, store_id) VALUES (?, ?)').run(gmId, id1712);
  const { createSession } = await import('../src/auth.js');
  const gm = new Client(ctx.base);
  gm.cookie = `pp_session=${createSession(ctx.db, gmId).token}`;
  assert.equal((await gm.get('/events')).status, 200);
  assert.equal((await gm.post('/events', { title: 'x', start: '2099-12-11', pct: '5', stores: [id1712] })).status, 403);
  assert.equal((await gm.post(`/events/${ev.id}`, { action: 'approve', pct: '5' })).status, 403);
  assert.doesNotMatch((await gm.get('/forecast')).text, /1717/);
});
