import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { maxDiscount, dealsFor, weekOutlook, templatePosts, writePosts } from '../src/coupons.js';
import { addDays, eachDay, today, weekFor } from '../src/calendar.js';
import { startApp, Client, OWNER, tempPasswordFrom } from './helpers.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

function fakeWriter(reply) {
  const calls = [];
  return { calls, beta: { messages: { create: async (p) => (calls.push(p), typeof reply === 'function' ? reply(p) : reply) } } };
}
const postsReply = (posts) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ posts }) }] });

test('largest discount keeps food + labor at or under 70% of the discounted price', () => {
  close(maxDiscount(0.3, 0.25), 1 - 0.55 / 0.7);
  assert.equal(maxDiscount(0.4, 0.35), 0);
  assert.equal(maxDiscount(null, 0.25), null);
  // Check the rule itself: costs over the discounted price stay at 70%.
  const d = maxDiscount(0.32, 0.27);
  close((0.32 + 0.27) / (1 - d), 0.7);
});

test('deals round down so they never break the margin', () => {
  const deals = dealsFor(1 - 0.55 / 0.7, 21.5); // about 21.4%
  assert.deepEqual(deals.map((d) => d.text), ['20% off any online order', '$5 off online orders of $25 or more']);
  for (const d of deals) assert.ok(d.discount <= 1 - 0.55 / 0.7);
  assert.equal(dealsFor(0.6, 20)[0].text, '30% off any online order'); // capped at 30%
  assert.deepEqual(dealsFor(0.04, 20), []);
  assert.deepEqual(dealsFor(null, 20), []);
});

test('templates use the deal wording exactly', () => {
  const o = { store: { town: 'Adel' } };
  const posts = templatePosts(o, { text: '20% off any online order' });
  assert.equal(posts.length, 3);
  for (const p of posts) assert.match(p.text, /20% off any online order/);
});

test('Claude writes posts with the offer fixed and refusals are reported', async () => {
  const o = { store: { town: 'Perry' }, events: [{ title: 'Winter fair' }] };
  const deal = { text: '$4 off online orders of $20 or more' };
  const client = fakeWriter(postsReply([{ channel: 'Facebook', text: ' Hello Perry ' }, { channel: 'Instagram', text: '' }]));
  const posts = await writePosts(client, o, deal);
  assert.deepEqual(posts, [{ channel: 'Facebook', text: 'Hello Perry' }]);
  const sent = client.calls[0];
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.fallbacks, 'default');
  assert.match(sent.messages[0].content, /\$4 off online orders of \$20 or more/);
  assert.match(sent.messages[0].content, /Winter fair/);
  await assert.rejects(writePosts(fakeWriter({ stop_reason: 'refusal', content: [] }), o, deal), /declined/);
  await assert.rejects(writePosts(fakeWriter(postsReply([])), o, deal), /No posts/);
});

let ctx;
beforeEach(async () => {
  ctx = await startApp({
    writerClient: fakeWriter(postsReply([{ channel: 'Facebook', text: 'Fresh post from Claude for Adel' }])),
  });
});
afterEach(() => ctx.close());

// Four full weeks of daily uploads before this week, then an approved slow event this week.
function seed(storeNumber, { sales = 2000, slowPct = -0.1 } = {}) {
  const now = today('America/Chicago');
  const week = weekFor(now);
  const id = ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(storeNumber).id;
  const ins = ctx.db.prepare("INSERT INTO report_rows (store_id, report, start_date, end_date, data) VALUES (?, 'summary', ?, ?, ?)");
  for (const d of eachDay(addDays(week.start, -28), addDays(week.start, -1))) {
    ins.run(id, d, d, JSON.stringify({ sales, pcya: 0, orders: 100, food_pct: 0.3, labor_pct: 0.25 }));
  }
  if (slowPct) {
    ctx.db
      .prepare("INSERT INTO events (store_id, title, start_date, end_date, pct, status) VALUES (?, 'Ice storm', ?, ?, ?, 'approved')")
      .run(id, week.start, week.end, slowPct);
  }
  return { id, now, week };
}

test('a store forecast below its average week gets deals inside the margin', () => {
  const { id, now } = seed('1712');
  const stores = ctx.db.prepare('SELECT * FROM stores WHERE id = ?').all(id);
  const [o] = weekOutlook(ctx.db, stores, now);
  close(o.average, 14000);
  close(o.forecast, 12600);
  assert.equal(o.below, true);
  close(o.vsAverage, -0.1);
  close(o.gap, 1400);
  close(o.avgTicket, 20);
  assert.deepEqual(o.deals.map((d) => d.text), ['20% off any online order', '$4 off online orders of $20 or more']);
  assert.deepEqual(o.events.map((e) => e.title), ['Ice storm']);
});

test('coupon page shows deals for slow stores and writes posts with Claude', async () => {
  const { id } = seed('1712');
  seed('1717', { slowPct: 0 });
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const page = await owner.get('/social');
  assert.equal(page.status, 200);
  assert.match(page.text, /Forecast −10.0% below an average week/);
  assert.match(page.text, /20% off any online order/);
  assert.match(page.text, /No coupon needed/);
  assert.ok(page.text.indexOf('1712 Adel') < page.text.indexOf('1717 Carroll'), 'slow stores come first');

  const written = await owner.post('/social/write', { store: id, deal: 0 });
  assert.equal(written.status, 200);
  assert.match(written.text, /Fresh post from Claude for Adel/);
  assert.match(written.text, /Written by Claude/);
});

test('a GM can only write posts for their own store', async () => {
  const { id } = seed('1712');
  const other = ctx.db.prepare("SELECT id FROM stores WHERE number = '1731'").get().id;
  const owner = new Client(ctx.base);
  await owner.login(OWNER.login, OWNER.password);
  const made = await owner.post('/admin/users', { login: 'gm1712@example.com', name: 'Adel GM', role: 'gm', stores: String(id) });
  const temp = tempPasswordFrom(made.text);
  const gm = new Client(ctx.base);
  await gm.login('gm1712@example.com', temp);
  await gm.post('/account/password', { current: temp, next: 'gm-password-123', confirm: 'gm-password-123' });
  const page = await gm.get('/social');
  assert.match(page.text, /1712 Adel/);
  assert.doesNotMatch(page.text, /1731 Norwalk/);
  assert.equal((await gm.post('/social/write', { store: other, deal: 0 })).status, 403);
});
