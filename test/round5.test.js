import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { laborHours } from '../src/forecast.js';
import { cashAlerts, certAlerts } from '../src/alerts.js';
import { dailyWeather, suggestionFor, saveWeather } from '../src/weather.js';
import { buildDigest, recipients, sendDigests } from '../src/digest.js';
import { addDays, eachDay, today, weekFor } from '../src/calendar.js';
import { startApp, Client, OWNER, tempPasswordFrom } from './helpers.js';

const TZ = 'America/Chicago';
let ctx;
const fakeMailer = () => {
  const sent = [];
  return { sent, send: async (m) => sent.push(m) };
};
const mailer = fakeMailer();

// A stand-in for the weather service: a point lookup, then a grid forecast.
function weatherFetch(grid) {
  return async (url) => ({
    ok: true,
    json: async () => (url.includes('/points/') ? { properties: { forecastGridData: 'https://api.weather.gov/gridpoints/DMX/50,60' } } : grid),
  });
}

beforeEach(async () => {
  mailer.sent.length = 0;
  ctx = await startApp({ mailer, weatherFetch: weatherFetch(gridFor(today(TZ))) });
});
afterEach(() => ctx.close());

const storeId = (n) => ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(n).id;
function seedDaily(n, start, end, data) {
  const ins = ctx.db.prepare("INSERT OR REPLACE INTO report_rows (store_id, report, start_date, end_date, data) VALUES (?, 'summary', ?, ?, ?)");
  for (const d of eachDay(start, end)) ins.run(storeId(n), d, d, JSON.stringify({ sales: 2000, pcya: 0, orders: 100, ...data }));
}
async function owner() {
  const c = new Client(ctx.base);
  await c.login(OWNER.login, OWNER.password);
  return c;
}
async function makeUser(o, { login, role, stores }) {
  const made = await o.post('/admin/users', { login, name: login, role, stores: stores.map(storeId).map(String) });
  const temp = tempPasswordFrom(made.text);
  const c = new Client(ctx.base);
  await c.login(login, temp);
  await c.post('/account/password', { current: temp, next: 'user-password-123', confirm: 'user-password-123' });
  return c;
}

// Grid forecast in millimeters and °C, in the NWS layout.
function gridFor(day) {
  const at = (d, h) => `${d}T${String(h).padStart(2, '0')}:00:00-06:00/PT6H`;
  const d1 = addDays(day, 1);
  const d2 = addDays(day, 2);
  const d3 = addDays(day, 3);
  return {
    properties: {
      snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: at(d1, 6), value: 50.8 }, { validTime: at(d1, 12), value: 25.4 }, { validTime: at(d2, 6), value: 203.2 }] },
      iceAccumulation: { uom: 'wmoUnit:mm', values: [] },
      quantitativePrecipitation: { uom: 'wmoUnit:mm', values: [{ validTime: at(d3, 6), value: 10 }] },
      maxTemperature: { uom: 'wmoUnit:degC', values: [{ validTime: at(d1, 7), value: -5 }, { validTime: at(d3, 7), value: 8 }] },
    },
  };
}

test('labor hours are forecast sales divided by the SPLH goal, to the half hour', async () => {
  assert.equal(laborHours(2550, 51), 50);
  assert.equal(laborHours(2575, 51), 50.5);
  assert.equal(laborHours(2000, null), null);
  const week = weekFor(today(TZ));
  seedDaily('1712', addDays(week.start, -28), addDays(week.start, -1), {});
  const o = await owner();
  const page = await o.get(`/forecast?view=week&date=${addDays(week.start, 7)}`);
  assert.match(page.text, /Labor hours to schedule/);
  // $2,000 a day at the 1712 goal of $51 SPLH is 39 hours a day; the week total adds the days: 273.
  assert.match(page.text, /<td class="num">39<\/td>/);
  assert.match(page.text, /Week total/);
  assert.match(page.text, /<strong>273<\/strong>/);
  // The day view still shows that day's whole week.
  const day = await o.get(`/forecast?view=day&date=${addDays(week.start, 9)}`);
  assert.match(day.text, /<strong>273<\/strong>/);
  // The store page's next-week table has a week total row.
  const id = ctx.db.prepare("SELECT id FROM stores WHERE number = '1712'").get().id;
  const store = await o.get(`/stores/${id}`);
  assert.match(store.text, /Week total[\s\S]*\$14,000[\s\S]*<strong>273 hrs<\/strong>/);
});

test('cash over/short beyond the limit is flagged, and the owner can change the limit', async () => {
  const t = today(TZ);
  seedDaily('1712', addDays(t, -3), addDays(t, -3), { cash_os: -62.5 });
  seedDaily('1717', addDays(t, -2), addDays(t, -2), { cash_os: 30 });
  const stores = ctx.db.prepare('SELECT * FROM stores').all();
  assert.deepEqual(cashAlerts(ctx.db, stores, t).map((a) => [a.store.number, a.amount]), [['1712', -62.5]]);
  const o = await owner();
  assert.match((await o.get('/metrics')).text, /Cash over\/short beyond \$50: 1712/);
  assert.equal((await o.post('/admin/goals/cash', { cash_limit: '$25' })).location, '/admin/goals?msg=saved');
  assert.equal(cashAlerts(ctx.db, stores, t).length, 2);
  assert.equal((await o.post('/admin/goals/cash', { cash_limit: 'x' })).status, 400);
});

test('certificates warn 60 days ahead, and GMs can see but not change them', async () => {
  const t = today(TZ);
  const o = await owner();
  await o.post('/certs', { store: storeId('1712'), kind: 'cfpm', holder: 'Sam Lee', number: 'SS-1', expires_on: addDays(t, 30) });
  await o.post('/certs', { store: storeId('1712'), kind: 'license', holder: 'Batz', number: 'L-1', expires_on: addDays(t, 200) });
  await o.post('/certs', { store: storeId('1717'), kind: 'license', expires_on: addDays(t, -1) });
  const stores = ctx.db.prepare('SELECT * FROM stores').all();
  const { expiring, missing } = certAlerts(ctx.db, stores, t);
  assert.deepEqual(expiring.map((c) => [c.store.number, c.kind, c.state]), [['1717', 'license', 'expired'], ['1712', 'cfpm', 'soon']]);
  assert.ok(missing.some((m) => m.store.number === '1717' && m.kind === 'license'), 'an expired license counts as missing');
  assert.match((await o.get('/metrics')).text, /1712 ServSafe manager \(CFPM\) \(Sam Lee\) expires in 30 days/);

  const gm = await makeUser(o, { login: 'gm1712@example.com', role: 'gm', stores: ['1712'] });
  const page = await gm.get('/certs');
  assert.match(page.text, /Sam Lee/);
  assert.doesNotMatch(page.text, /1717/);
  assert.equal((await gm.post('/certs', { store: storeId('1712'), kind: 'cfpm', expires_on: addDays(t, 9) })).status, 403);
});

test('GM notes are private to DMs and the owner', async () => {
  const o = await owner();
  const gm = await makeUser(o, { login: 'gm1712@example.com', role: 'gm', stores: ['1712'] });
  const dm = await makeUser(o, { login: 'dm@example.com', role: 'dm', stores: ['1712', '1717'] });
  await o.post('/notes', { store: storeId('1712'), body: 'Talked about late closes.' });
  assert.match((await dm.get(`/notes?store=${storeId('1712')}`)).text, /Talked about late closes/);
  assert.equal((await gm.get('/notes')).status, 403);
  assert.equal((await gm.post('/notes', { store: storeId('1712'), body: 'hi' })).status, 403);
  assert.equal((await dm.post('/notes', { store: storeId('1731'), body: 'not mine' })).status, 403);
});

test('weather days become suggestions that update while pending', async () => {
  const t = today(TZ);
  const days = dailyWeather(gridFor(t), TZ);
  const d1 = days.find((d) => d.date === addDays(t, 1));
  assert.ok(Math.abs(d1.snowIn - 3) < 1e-9);
  assert.equal(Math.round(d1.highF), 23);
  assert.deepEqual(suggestionFor(d1), { title: 'Snow (3.0 in)', pct: 0.08, why: 'People stay in and order delivery.' });
  assert.equal(suggestionFor(days.find((d) => d.date === addDays(t, 2))).title, 'Heavy snow (8.0 in)');
  assert.equal(suggestionFor(days.find((d) => d.date === addDays(t, 3))), null, '0.4 in of rain is under the line');
  assert.equal(suggestionFor({ snowIn: 0, iceIn: 0, rainIn: 0, highF: -2 }).title, 'Extreme cold (high -2°F)');

  const store = ctx.db.prepare("SELECT * FROM stores WHERE number = '1712'").get();
  assert.equal(saveWeather(ctx.db, store, days, t), 2);
  const first = ctx.db.prepare("SELECT * FROM events WHERE found_by = 'weather' ORDER BY start_date").all();
  assert.deepEqual(first.map((e) => [e.title, e.status]), [['Snow (3.0 in)', 'pending'], ['Heavy snow (8.0 in)', 'pending']]);
  ctx.db.prepare("UPDATE events SET status = 'approved' WHERE id = ?").run(first[1].id);
  // A new forecast: day 1 now 1.5 in, day 2 dropped off the map.
  saveWeather(ctx.db, store, [{ ...d1, snowIn: 1.5 }, { ...days[1], snowIn: 0 }], t);
  const after = ctx.db.prepare("SELECT title, status FROM events WHERE found_by = 'weather' ORDER BY start_date").all();
  assert.deepEqual(after.map((e) => [e.title, e.status]), [['Snow (1.5 in)', 'pending'], ['Heavy snow (8.0 in)', 'approved']]);
});

test('the owner can check the weather from the Events page', async () => {
  const o = await owner();
  assert.equal((await o.post('/events/weather')).location, '/events');
  const page = await o.get('/events');
  assert.match(page.text, /Heavy snow \(8\.0 in\)/);
  assert.match(page.text, /<span class="tag">weather<\/span>/);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM events WHERE found_by = 'weather'").get().n, 10, '2 days x 5 stores');
});

test('the morning email gives each person their own stores', async () => {
  const t = today(TZ);
  const y = addDays(t, -1);
  seedDaily('1712', addDays(y, -28), y, { splh: 55, food_var: 0.002, extremes_pct: 0.05, otd: 15, cash_os: 80 });
  const o = await owner();
  const gm = await makeUser(o, { login: 'gm1712@example.com', role: 'gm', stores: ['1712'] });
  await makeUser(o, { login: 'nogm', role: 'gm', stores: ['1717'] }); // login isn't an email and the store has none

  const list = recipients(ctx.db);
  assert.deepEqual(list.map((r) => [r.to, r.stores.length]), [['owner@example.com', 5], ['gm1712@example.com', 1]]);

  const gmUser = ctx.db.prepare("SELECT * FROM users WHERE login = 'gm1712@example.com'").get();
  const d = buildDigest(ctx.db, gmUser, t);
  assert.match(d.text, /1712 Adel: \$2,000 vs forecast \$2,000 \(\+0\.0%\)/);
  assert.match(d.text, /Cash over\/short beyond \$50:/);
  assert.doesNotMatch(d.text, /1717/);
  assert.doesNotMatch(d.text, /Store visits due/, 'GMs don’t get the DM visit list');
  assert.match(buildDigest(ctx.db, ctx.db.prepare("SELECT * FROM users WHERE role = 'owner'").get(), t).text, /Store visits due:/);

  const out = await sendDigests(ctx.db, { mailer, timeZone: TZ });
  assert.deepEqual(out.sent, ['owner@example.com', 'gm1712@example.com']);
  assert.equal(mailer.sent.length, 2);
  assert.match(mailer.sent[1].html, /1712 Adel/);
  assert.equal(JSON.parse(ctx.db.prepare("SELECT value FROM settings WHERE key = 'last_digest'").get().value).date, t);

  assert.match((await o.get('/digest')).text, /gm1712@example\.com/);
  assert.equal((await o.post('/digest/test')).location, '/digest?msg=sent');
  assert.equal(mailer.sent.at(-1).to, 'owner@example.com');
  assert.equal((await gm.get('/digest')).status, 403);
});
