import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, OWNER, tempPasswordFrom } from './helpers.js';
import { createLoginLimiter } from '../src/auth.js';
import { can, storesFor } from '../src/permissions.js';

let ctx;
beforeEach(async () => {
  ctx = await startApp();
});
afterEach(() => ctx.close());

const storeId = (number) => ctx.db.prepare('SELECT id FROM stores WHERE number = ?').get(number).id;

async function ownerClient() {
  const c = new Client(ctx.base);
  const res = await c.login(OWNER.login, OWNER.password);
  assert.equal(res.status, 302);
  assert.equal(res.location, '/');
  return c;
}

// Creates a login as the owner, then logs in as it and sets a real password.
async function createAndActivate(owner, { login, name, role, stores }) {
  const created = await owner.post('/admin/users', { login, name, role, stores: stores.map(storeId) });
  assert.equal(created.status, 200, created.text);
  const temp = tempPasswordFrom(created.text);
  assert.ok(temp, 'temporary password is shown');

  const c = new Client(ctx.base);
  const first = await c.login(login, temp);
  assert.equal(first.location, '/account/password');
  const blocked = await c.get('/');
  assert.equal(blocked.location, '/account/password', 'must pick a password before anything else');
  const changed = await c.post('/account/password', { current: temp, next: 'a-new-password', confirm: 'a-new-password' });
  assert.equal(changed.location, '/metrics?msg=password');
  return c;
}

test('pages need a login', async () => {
  const c = new Client(ctx.base);
  assert.equal((await c.get('/')).location, '/login');
  assert.equal((await c.get('/admin/users')).location, '/login');
  assert.equal((await c.get('/account/password')).location, '/login');
});

test('the owner sees all five Iowa stores', async () => {
  const owner = await ownerClient();
  const home = await owner.get('/metrics');
  for (const n of ['1712', '1717', '1731', '1777', '1785']) assert.match(home.text, new RegExp(`scope="row"><a href="/stores/\\d+">${n}</a> `));
});

test('a wrong password is refused, and repeated tries are locked out', async () => {
  await ctx.close();
  ctx = await startApp({ limiter: createLoginLimiter({ max: 3 }) });
  const c = new Client(ctx.base);
  for (let i = 0; i < 3; i++) assert.equal((await c.login(OWNER.login, 'wrong-password')).status, 401);
  assert.equal((await c.login(OWNER.login, OWNER.password)).status, 429);
});

test('a GM sees only their store and cannot open owner pages', async () => {
  const owner = await ownerClient();
  const gm = await createAndActivate(owner, { login: 'dp1712', name: 'Adel GM', role: 'gm', stores: ['1712'] });
  const home = await gm.get('/metrics');
  assert.match(home.text, /scope="row"><a href="\/stores\/\d+">1712<\/a> /);
  assert.doesNotMatch(home.text, /scope="row"><a href="\/stores\/\d+">1717<\/a> /);
  assert.equal((await gm.get('/admin/users')).status, 403);
  assert.equal((await gm.post('/admin/stores', { number: '9999', town: 'X', area: 'Y' })).status, 403);
});

test('a DM sees the stores assigned to them', async () => {
  const owner = await ownerClient();
  const dm = await createAndActivate(owner, { login: 'dm@example.com', name: 'DM', role: 'dm', stores: ['1731', '1777'] });
  const home = await dm.get('/metrics');
  assert.match(home.text, /scope="row"><a href="\/stores\/\d+">1731<\/a> /);
  assert.match(home.text, /scope="row"><a href="\/stores\/\d+">1777<\/a> /);
  assert.doesNotMatch(home.text, /scope="row"><a href="\/stores\/\d+">1785<\/a> /);
});

test('login rules: GM needs exactly one store, DM at least one, logins are unique', async () => {
  const owner = await ownerClient();
  const twoStores = await owner.post('/admin/users', { login: 'x', name: 'X', role: 'gm', stores: [storeId('1712'), storeId('1717')] });
  assert.equal(twoStores.status, 400);
  const noStores = await owner.post('/admin/users', { login: 'y', name: 'Y', role: 'dm' });
  assert.equal(noStores.status, 400);
  const dup = await owner.post('/admin/users', { login: OWNER.login.toUpperCase(), name: 'Dup', role: 'owner' });
  assert.equal(dup.status, 400);
  assert.match(dup.text, /already used/);
});

test('form posts need the CSRF token and must come from this site', async () => {
  const owner = await ownerClient();
  const noToken = await owner.request('POST', '/admin/stores', { number: '9999', town: 'X', area: 'Y' });
  assert.equal(noToken.status, 403);
  const res = await fetch(`${ctx.base}/login`, {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ login: OWNER.login, password: OWNER.password }),
    redirect: 'manual',
  });
  assert.equal(res.status, 403);
});

test('the owner cannot remove their own Owner role or turn off their own login', async () => {
  const owner = await ownerClient();
  const me = ctx.db.prepare('SELECT id FROM users WHERE login = ?').get(OWNER.login).id;
  const demote = await owner.post(`/admin/users/${me}`, { login: OWNER.login, name: OWNER.name, role: 'dm', stores: storeId('1712'), active: 'on' });
  assert.equal(demote.status, 400);
  const off = await owner.post(`/admin/users/${me}`, { login: OWNER.login, name: OWNER.name, role: 'owner' });
  assert.equal(off.status, 400);
});

test('turning a login off, or resetting its password, logs that person out', async () => {
  const owner = await ownerClient();
  const gm = await createAndActivate(owner, { login: 'dp1717', name: 'Carroll GM', role: 'gm', stores: ['1717'] });
  const id = ctx.db.prepare("SELECT id FROM users WHERE login = 'dp1717'").get().id;

  const reset = await owner.post(`/admin/users/${id}/reset-password`);
  assert.ok(tempPasswordFrom(reset.text));
  assert.equal((await gm.get('/')).location, '/login');

  const gm2 = new Client(ctx.base);
  await gm2.login('dp1717', tempPasswordFrom(reset.text));
  await gm2.post('/account/password', { current: tempPasswordFrom(reset.text), next: 'another-password', confirm: 'another-password' });
  assert.equal((await gm2.get('/metrics')).status, 200);

  const off = await owner.post(`/admin/users/${id}`, { login: 'dp1717', name: 'Carroll GM', role: 'gm', stores: storeId('1717') });
  assert.equal(off.location, '/admin/users?msg=saved');
  assert.equal((await gm2.get('/')).location, '/login');
  assert.equal((await gm2.login('dp1717', 'another-password')).status, 401);
});

test('the owner can add a store, and names are escaped on the page', async () => {
  const owner = await ownerClient();
  const added = await owner.post('/admin/stores', { number: '6101', town: 'Lincoln', area: 'Lincoln' });
  assert.equal(added.location, '/admin/stores?msg=storeAdded');
  assert.match((await owner.get('/metrics')).text, /scope="row"><a href="\/stores\/\d+">6101<\/a> /);

  await owner.post('/admin/users', { login: 'xss', name: '<script>alert(1)</script>', role: 'gm', stores: storeId('1712') });
  const list = await owner.get('/admin/users');
  assert.doesNotMatch(list.text, /<script>alert/);
  assert.match(list.text, /&lt;script&gt;/);
});

test('role limits', () => {
  const owner = { id: 1, role: 'owner' };
  const dm = { id: 2, role: 'dm' };
  const gm = { id: 3, role: 'gm' };
  assert.ok(can(owner, 'users.manage'));
  assert.ok(!can(dm, 'users.manage'));
  assert.ok(can(dm, 'audits.run'));
  assert.ok(!can(gm, 'audits.run'));
  assert.ok(!can(gm, 'metrics.viewOtherStores'));
  assert.ok(!can(null, 'users.manage'));
  assert.equal(storesFor(ctx.db, owner).length, 5);
  assert.equal(storesFor(ctx.db, gm).length, 0);
});
