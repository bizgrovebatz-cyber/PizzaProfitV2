import express from 'express';
import { hashPassword, randomPassword, destroySessions } from '../auth.js';
import { can, ROLES } from '../permissions.js';
import { transaction } from '../db.js';
import { html, layout, csrfField } from '../views.js';

const MESSAGES = {
  saved: 'Saved.',
  storeAdded: 'Store added.',
};

export function requireCapability(capability) {
  return (req, res, next) => {
    if (!can(req.user, capability)) return res.status(403).send(layout(req, { title: 'Not allowed', body: html`<h1>You don’t have access to this page.</h1>` }));
    next();
  };
}

// Checks a submitted login form. Returns { values, error }.
function readUserForm(db, body, { editing, self } = {}) {
  const values = {
    name: String(body.name || '').trim(),
    login: String(body.login || '').trim(),
    role: String(body.role || ''),
    storeIds: [].concat(body.stores || []).map(Number).filter(Boolean),
    active: editing ? body.active === 'on' : true,
  };
  const validStoreIds = new Set(db.prepare('SELECT id FROM stores').all().map((s) => s.id));
  values.storeIds = values.storeIds.filter((id) => validStoreIds.has(id));

  if (!values.name) return { values, error: 'Enter a name.' };
  if (!values.login || /\s/.test(values.login)) return { values, error: 'Enter an email or username with no spaces.' };
  if (!ROLES[values.role]) return { values, error: 'Pick a role.' };
  if (values.role === 'gm' && values.storeIds.length !== 1) return { values, error: 'A General Manager login needs exactly one store.' };
  if (values.role === 'dm' && values.storeIds.length === 0) return { values, error: 'Pick at least one store for a District Manager.' };
  if (self && values.role !== 'owner') return { values, error: 'You can’t remove the Owner role from your own login.' };
  if (self && !values.active) return { values, error: 'You can’t turn off your own login.' };
  if (values.role === 'owner') values.storeIds = []; // The owner sees every store.
  return { values, error: null };
}

function activeOwnerCount(db, exceptId) {
  return db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1 AND id != ?").get(exceptId ?? 0).n;
}

function setStores(db, userId, storeIds) {
  db.prepare('DELETE FROM user_stores WHERE user_id = ?').run(userId);
  const ins = db.prepare('INSERT INTO user_stores (user_id, store_id) VALUES (?, ?)');
  for (const id of storeIds) ins.run(userId, id);
}

export function adminRoutes({ db }) {
  const r = express.Router();
  const allStores = () => db.prepare('SELECT * FROM stores ORDER BY active DESC, number').all();

  const userForm = (req, { action, values, editing, error, extra = '' }) => {
    const stores = allStores();
    return layout(req, {
      title: editing ? 'Edit login' : 'New login',
      flash: error && { type: 'error', text: error },
      body: html`<h1>${editing ? `Edit ${values.name}` : 'New login'}</h1>
      <form method="post" action="${action}" class="card">
        ${csrfField(req)}
        <label for="name">Name</label>
        <input type="text" id="name" name="name" value="${values.name}" required>
        <label for="login">Email or username (what they type to log in)</label>
        <input type="text" id="login" name="login" value="${values.login}" autocomplete="off" required>
        <label for="role">Role</label>
        <select id="role" name="role" required>
          <option value="">Pick a role</option>
          ${Object.entries(ROLES).map(([k, v]) => html`<option value="${k}" ${values.role === k && 'selected'}>${v}</option>`)}
        </select>
        <label>Stores (a General Manager gets one store; the Owner always sees every store)</label>
        <div class="checks">
          ${stores.map(
            (s) => html`<label><input type="checkbox" name="stores" value="${s.id}" ${values.storeIds.includes(s.id) && 'checked'}>
              ${s.number} ${s.town}${!s.active && ' (inactive)'}</label>`,
          )}
        </div>
        ${editing && html`<div class="checks"><label><input type="checkbox" name="active" ${values.active && 'checked'}> Login is active</label></div>`}
        <button>${editing ? 'Save' : 'Create login'}</button>
        <a href="/admin/users" class="button secondary" style="background:#fff;color:inherit;border:1px solid var(--line)">Cancel</a>
      </form>
      ${extra}`,
    });
  };

  const tempPasswordPage = (req, user, password, intro) =>
    layout(req, {
      title: 'Temporary password',
      body: html`<div class="card narrow">
        <h1>${intro}</h1>
        <p>Give ${user.name} this temporary password. They’ll pick their own the first time they log in.</p>
        <p>Login: <span class="code">${user.login}</span></p>
        <p>Password: <span class="code">${password}</span></p>
        <p class="muted">This password won’t be shown again.</p>
        <a href="/admin/users" class="button">Back to logins</a>
      </div>`,
    });

  r.get('/users', (req, res) => {
    const users = db.prepare('SELECT * FROM users ORDER BY active DESC, role, name').all();
    const storeRows = db
      .prepare('SELECT us.user_id, s.number FROM user_stores us JOIN stores s ON s.id = us.store_id ORDER BY s.number')
      .all();
    const storesByUser = new Map();
    for (const row of storeRows) storesByUser.set(row.user_id, [...(storesByUser.get(row.user_id) || []), row.number]);
    res.send(
      layout(req, {
        title: 'Logins',
        flash: MESSAGES[req.query.msg] && { type: 'ok', text: MESSAGES[req.query.msg] },
        body: html`<h1>Logins</h1>
        <p><a href="/admin/users/new" class="button" style="margin-top:0">New login</a></p>
        <table>
          <thead><tr><th>Name</th><th>Login</th><th>Role</th><th>Stores</th><th>Status</th></tr></thead>
          <tbody>
          ${users.map(
            (u) => html`<tr>
              <td><a href="/admin/users/${u.id}">${u.name}</a></td>
              <td>${u.login}</td>
              <td>${ROLES[u.role]}</td>
              <td>${u.role === 'owner' ? 'All' : (storesByUser.get(u.id) || []).join(', ') || '—'}</td>
              <td>${u.active ? (u.must_change_password ? html`<span class="tag">Hasn’t logged in yet</span>` : 'Active') : html`<span class="tag">Off</span>`}</td>
            </tr>`,
          )}
          </tbody>
        </table>`,
      }),
    );
  });

  r.get('/users/new', (req, res) => {
    res.send(userForm(req, { action: '/admin/users', values: { name: '', login: '', role: '', storeIds: [] } }));
  });

  r.post('/users', (req, res) => {
    const { values, error } = readUserForm(db, req.body);
    if (!error && db.prepare('SELECT 1 FROM users WHERE login = ?').get(values.login)) {
      return res.status(400).send(userForm(req, { action: '/admin/users', values, error: 'That email or username is already used.' }));
    }
    if (error) return res.status(400).send(userForm(req, { action: '/admin/users', values, error }));

    const password = randomPassword();
    const user = transaction(db, () => {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO users (login, name, role, password_hash, must_change_password) VALUES (?, ?, ?, ?, 1)')
        .run(values.login, values.name, values.role, hashPassword(password));
      setStores(db, Number(lastInsertRowid), values.storeIds);
      return { ...values, id: Number(lastInsertRowid) };
    });
    res.send(tempPasswordPage(req, user, password, 'Login created'));
  });

  const loadUser = (id) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!user) return null;
    user.storeIds = db.prepare('SELECT store_id FROM user_stores WHERE user_id = ?').all(user.id).map((r) => r.store_id);
    return user;
  };

  r.get('/users/:id', (req, res) => {
    const user = loadUser(req.params.id);
    if (!user) return res.status(404).send(layout(req, { title: 'Not found', body: html`<h1>Login not found.</h1>` }));
    res.send(
      userForm(req, {
        action: `/admin/users/${user.id}`,
        editing: true,
        values: { ...user, active: !!user.active },
        extra: user.id === req.user.id ? '' : resetSection(req, user),
      }),
    );
  });

  const resetSection = (req, user) =>
    html`<form method="post" action="/admin/users/${user.id}/reset-password" class="card">
      ${csrfField(req)}
      <h2 style="margin-top:0">Forgot their password?</h2>
      <p>This makes a new temporary password and logs ${user.name} out everywhere.</p>
      <button class="secondary">Reset password</button>
    </form>`;

  r.post('/users/:id', (req, res) => {
    const user = loadUser(req.params.id);
    if (!user) return res.status(404).send('Login not found.');
    const self = user.id === req.user.id;
    const { values, error: formError } = readUserForm(db, req.body, { editing: true, self });
    let error = formError;
    if (!error && db.prepare('SELECT 1 FROM users WHERE login = ? AND id != ?').get(values.login, user.id)) {
      error = 'That email or username is already used.';
    }
    if (!error && user.role === 'owner' && (values.role !== 'owner' || !values.active) && activeOwnerCount(db, user.id) === 0) {
      error = 'There has to be at least one active Owner login.';
    }
    const action = `/admin/users/${user.id}`;
    if (error) {
      const extra = self ? '' : resetSection(req, user);
      return res.status(400).send(userForm(req, { action, editing: true, values, error, extra }));
    }

    transaction(db, () => {
      db.prepare('UPDATE users SET name = ?, login = ?, role = ?, active = ? WHERE id = ?').run(
        values.name,
        values.login,
        values.role,
        values.active ? 1 : 0,
        user.id,
      );
      setStores(db, user.id, values.storeIds);
      if (!values.active) destroySessions(db, user.id);
    });
    res.redirect('/admin/users?msg=saved');
  });

  r.post('/users/:id/reset-password', (req, res) => {
    const user = loadUser(req.params.id);
    if (!user) return res.status(404).send('Login not found.');
    if (user.id === req.user.id) return res.redirect('/account/password');
    const password = randomPassword();
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(password), user.id);
    destroySessions(db, user.id);
    res.send(tempPasswordPage(req, user, password, 'Password reset'));
  });

  // Stores
  const storesPage = (req, { flash, form = {} } = {}) =>
    layout(req, {
      title: 'Stores',
      flash,
      body: html`<h1>Stores</h1>
      <table>
        <thead><tr><th>Store</th><th>Town</th><th>Area</th><th>Store email</th><th>Map point</th><th>Status</th><th>Forecast</th><th></th></tr></thead>
        <tbody>
        ${allStores().map(
          (s) => html`<tr>
            <td>${s.number}</td>
            <td><input type="text" name="town" value="${s.town}" aria-label="Town" form="store-${s.id}"></td>
            <td><input type="text" name="area" value="${s.area}" aria-label="Area" form="store-${s.id}"></td>
            <td><input type="email" name="email" value="${s.email}" aria-label="Store email" form="store-${s.id}" placeholder="For visit reports"></td>
            <td><input type="text" name="point" value="${s.lat !== null && s.lat !== undefined ? `${s.lat}, ${s.lon}` : ''}" aria-label="Map point" form="store-${s.id}" placeholder="lat, long" title="For the weather forecast" size="16"></td>
            <td><label class="checks" style="margin:0"><input type="checkbox" name="active" form="store-${s.id}" ${s.active && 'checked'}> Active</label></td>
            <td><label class="checks" style="margin:0" title="Use this for a store without a normal year of sales behind it"><input type="checkbox" name="recent_only" form="store-${s.id}" ${s.forecast_recent_only && 'checked'}> Recent weeks only</label></td>
            <td><form method="post" action="/admin/stores/${s.id}" id="store-${s.id}" class="inline">
              ${csrfField(req)}<button class="secondary" style="margin:0">Save</button>
            </form></td>
          </tr>`,
        )}
        </tbody>
      </table>
      <form method="post" action="/admin/stores" class="card" style="margin-top:20px">
        ${csrfField(req)}
        <h2 style="margin-top:0">Add a store</h2>
        <label for="number">Store number</label>
        <input type="text" id="number" name="number" value="${form.number}" required>
        <label for="town">Town</label>
        <input type="text" id="town" name="town" value="${form.town}" required>
        <label for="area">Area</label>
        <input type="text" id="area" name="area" value="${form.area ?? 'Iowa'}" required>
        <button>Add store</button>
      </form>`,
    });

  r.get('/stores', (req, res) => {
    res.send(storesPage(req, { flash: MESSAGES[req.query.msg] && { type: 'ok', text: MESSAGES[req.query.msg] } }));
  });

  r.post('/stores', (req, res) => {
    const form = {
      number: String(req.body.number || '').trim(),
      town: String(req.body.town || '').trim(),
      area: String(req.body.area || '').trim(),
    };
    let error = null;
    if (!/^\d{3,6}$/.test(form.number)) error = 'Store numbers are 3 to 6 digits.';
    else if (!form.town || !form.area) error = 'Enter the town and area.';
    else if (db.prepare('SELECT 1 FROM stores WHERE number = ?').get(form.number)) error = 'That store is already listed.';
    if (error) return res.status(400).send(storesPage(req, { flash: { type: 'error', text: error }, form }));
    db.prepare('INSERT INTO stores (number, town, area) VALUES (?, ?, ?)').run(form.number, form.town, form.area);
    res.redirect('/admin/stores?msg=storeAdded');
  });

  r.post('/stores/:id', (req, res) => {
    const town = String(req.body.town || '').trim();
    const area = String(req.body.area || '').trim();
    const email = String(req.body.email || '').trim();
    if (!town || !area) return res.status(400).send(storesPage(req, { flash: { type: 'error', text: 'Enter the town and area.' } }));
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).send(storesPage(req, { flash: { type: 'error', text: 'That store email doesn’t look right.' } }));
    const point = String(req.body.point ?? '').trim();
    const m = point.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (point && (!m || Math.abs(Number(m[1])) > 90 || Math.abs(Number(m[2])) > 180)) {
      return res.status(400).send(storesPage(req, { flash: { type: 'error', text: 'Enter the map point as latitude, longitude, like 41.61, -94.02.' } }));
    }
    db.prepare('UPDATE stores SET lat = ?, lon = ? WHERE id = ?').run(m ? Number(m[1]) : null, m ? Number(m[2]) : null, Number(req.params.id));
    db.prepare('UPDATE stores SET town = ?, area = ?, email = ?, active = ?, forecast_recent_only = ? WHERE id = ?').run(
      town,
      area,
      email,
      req.body.active === 'on' ? 1 : 0,
      req.body.recent_only === 'on' ? 1 : 0,
      Number(req.params.id),
    );
    res.redirect('/admin/stores?msg=saved');
  });

  return r;
}
