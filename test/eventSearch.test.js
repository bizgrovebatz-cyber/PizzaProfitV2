import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanFindings, searchStore, saveFindings, runSearch, buildPrompt } from '../src/eventSearch.js';
import { openDb } from '../src/db.js';
import { startApp, Client, OWNER } from './helpers.js';

const item = (over = {}) => ({
  kind: 'event', title: 'Homecoming game', start_date: '2026-12-11', end_date: '2026-12-11',
  effect: 'busier', suggested_percent: 12, why: 'Big crowd in town', source_url: 'https://example.com/game', ...over,
});

// A stand-in for the Anthropic client that replies with the given responses in order.
function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        create: async (params) => {
          calls.push(structuredClone(params));
          const next = responses.shift();
          if (next instanceof Error) throw next;
          return next;
        },
      },
    },
  };
}
const recorded = (items) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'record_findings', input: { items } }] });

test('findings are checked, clipped to the dates, and signed by effect', () => {
  const out = cleanFindings(
    [
      item(),
      item({ title: 'Fair', start_date: '2026-12-05', end_date: '2026-12-09', effect: 'slower', suggested_percent: 10 }),
      item({ title: 'Too late', start_date: '2026-12-20', end_date: '2026-12-20' }),
      item({ title: 'Bad date', start_date: '12/11/2026' }),
      item({ title: 'Huge', suggested_percent: 90, source_url: 'javascript:alert(1)' }),
      { kind: 'other' },
    ],
    '2026-12-07',
    '2026-12-13',
  );
  assert.deepEqual(out.map((f) => f.title), ['Homecoming game', 'Fair', 'Huge']);
  assert.equal(out[0].pct, 0.12);
  assert.equal(out[1].start_date, '2026-12-07');
  assert.equal(out[1].pct, -0.1);
  assert.equal(out[2].pct, 0.3);
  assert.equal(out[2].source_url, '');
});

test('the search resumes paused turns and reads the recorded findings', async () => {
  const client = fakeClient([
    { stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }], container: { id: 'c1' } },
    recorded([item()]),
  ]);
  const store = { number: '1712', town: 'Adel' };
  const out = await searchStore(client, store, '2026-12-07', '2026-12-13');
  assert.equal(out.length, 1);
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].model, 'claude-opus-5-5');
  assert.equal(client.calls[0].tools[0].type, 'web_search_20260318');
  assert.equal(client.calls[0].tools[0].user_location.city, 'Adel');
  assert.equal(client.calls[1].container, 'c1');
  assert.equal(client.calls[1].messages.at(-1).role, 'assistant', 'a paused turn is sent back unchanged');
  assert.match(buildPrompt(store, '2026-12-07', '2026-12-13'), /Adel, Iowa/);
});

test('a refusal is reported as an error', async () => {
  const client = fakeClient([{ stop_reason: 'refusal', content: [] }]);
  await assert.rejects(searchStore(client, { number: '1', town: 'X' }, '2026-12-07', '2026-12-13'), /declined/);
});

test('saved findings wait for approval and are not added twice', () => {
  const db = openDb(':memory:');
  const id = db.prepare("SELECT id FROM stores WHERE number = '1712'").get().id;
  const f = cleanFindings([item()], '2026-12-07', '2026-12-13');
  assert.equal(saveFindings(db, id, f), 1);
  assert.equal(saveFindings(db, id, cleanFindings([item({ title: 'HOMECOMING  game!' })], '2026-12-07', '2026-12-13')), 0);
  const ev = db.prepare('SELECT * FROM events').get();
  assert.equal(ev.status, 'pending');
  assert.equal(ev.found_by, 'search');
  assert.equal(ev.pct, 0.12);
});

test('one store failing doesn’t stop the others, and the run is recorded', async () => {
  const db = openDb(':memory:');
  const client = fakeClient([recorded([item()]), new Error('network down'), recorded([]), recorded([item({ title: 'Parade' })]), recorded([])]);
  const summary = await runSearch(db, { client, todayDate: '2026-12-07' });
  assert.equal(summary.end, '2026-12-13');
  assert.equal(summary.added, 2);
  assert.deepEqual(summary.errors, ['1717: network down']);
  assert.equal(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'last_search'").get().value).added, 2);
});

test('the owner can start a search from the Events page', async () => {
  const client = fakeClient([recorded([]), recorded([]), recorded([]), recorded([]), recorded([])]);
  const ctx = await startApp({ searchClient: client });
  try {
    const owner = new Client(ctx.base);
    await owner.login(OWNER.login, OWNER.password);
    assert.match((await owner.get('/events')).text, /Search again now/);
    const res = await owner.post('/events/search');
    assert.equal(res.location, '/events?msg=searching');
    for (let i = 0; i < 50 && !ctx.db.prepare("SELECT 1 FROM settings WHERE key = 'last_search'").get(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(client.calls.length, 5);
  } finally {
    await ctx.close();
  }
});
