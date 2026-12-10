import express from 'express';
import { storesFor, canSeeStore } from '../permissions.js';
import { html, layout, csrfField } from '../views.js';

// Private notes about each store's GM. The route is mounted for DMs and the owner only.
export function notesRoutes({ db, timeZone }) {
  const r = express.Router();
  const when = (sqlTime) =>
    new Date(sqlTime.replace(' ', 'T') + 'Z').toLocaleString('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  r.get('/', (req, res) => {
    const stores = storesFor(db, req.user);
    const storeId = Number(req.query.store) || stores[0]?.id;
    const store = stores.find((s) => s.id === storeId);
    const gms = store
      ? db.prepare("SELECT u.name FROM users u JOIN user_stores us ON us.user_id = u.id WHERE us.store_id = ? AND u.role = 'gm' AND u.active = 1").all(store.id)
      : [];
    const notes = store
      ? db.prepare('SELECT n.*, u.name AS author FROM gm_notes n LEFT JOIN users u ON u.id = n.author_id WHERE n.store_id = ? ORDER BY n.id DESC LIMIT 200').all(store.id)
      : [];
    const body = html`<h1>GM notes</h1>
      <p class="note">Private. Only DMs and the owner can see these; GMs never do.</p>
      <div class="seg">${stores.map((s) => html`<a href="/notes?store=${s.id}" class="${s.id === storeId && 'on'}">${s.number} ${s.town}</a>`)}</div>
      ${store &&
      html`<p>GM: ${gms.length ? gms.map((g) => g.name).join(', ') : html`<span class="muted">no GM login yet</span>`}</p>
        <form method="post" action="/notes" class="card">
          ${csrfField(req)}<input type="hidden" name="store" value="${store.id}">
          <label for="body">Add a note</label>
          <textarea id="body" name="body" rows="3" style="width:100%" maxlength="5000" required></textarea>
          <button>Save note</button>
        </form>
        ${notes.length
          ? notes.map(
              (n) => html`<div class="card"><div class="note">${when(n.created_at)} · ${n.author || 'former user'}</div>
                <p style="white-space:pre-wrap;margin-bottom:0">${n.body}</p></div>`,
            )
          : html`<p class="muted">No notes yet.</p>`}`}`;
    res.send(layout(req, { title: 'GM notes', body }));
  });

  r.post('/', (req, res) => {
    const storeId = Number(req.body.store);
    const body = String(req.body.body || '').trim().slice(0, 5000);
    if (!canSeeStore(db, req.user, storeId)) return res.status(403).send('Not allowed.');
    if (body) db.prepare('INSERT INTO gm_notes (store_id, author_id, body) VALUES (?, ?, ?)').run(storeId, req.user.id, body);
    res.redirect(`/notes?store=${storeId}`);
  });

  return r;
}
