import express from 'express';
import { storesFor, canSeeStore, can } from '../permissions.js';
import { today, isDate, prettyDate } from '../calendar.js';
import { CERT_KINDS, WARN_DAYS, certificates, certStatus, certAlerts } from '../alerts.js';
import { html, layout, csrfField } from '../views.js';

export function certsRoutes({ db, timeZone }) {
  const r = express.Router();

  const page = (req, { flash, form = {} } = {}) => {
    const now = today(timeZone);
    const stores = storesFor(db, req.user);
    const manage = can(req.user, 'certs.manage');
    const certs = certificates(db, stores).map((c) => ({ ...c, ...certStatus(c, now) }));
    const { missing } = certAlerts(db, stores, now);
    const when = (c) =>
      c.state === 'expired' ? `expired ${-c.daysLeft} day${c.daysLeft === -1 ? '' : 's'} ago` : `${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left`;
    const body = html`<h1>Certificates and licenses</h1>
      <p>ServSafe manager certificates (Iowa requires a Certified Food Protection Manager) and food licenses.
        Anything expiring within ${WARN_DAYS} days shows here, on the Metrics page and in the morning email.</p>
      ${missing.length > 0 && html`<p class="flash warn">Nothing current on file: ${missing.map((m) => `${m.store.number} ${CERT_KINDS[m.kind]}`).join(', ')}.</p>`}
      ${certs.length
        ? html`<table><thead><tr><th>Store</th><th>Type</th><th>Name</th><th>Number</th><th>Expires</th><th></th></tr></thead><tbody>
          ${certs.map(
            (c) => html`<tr>
              <td>${c.store.number} <span class="muted">${c.store.town}</span></td>
              <td>${CERT_KINDS[c.kind]}</td><td>${c.holder}</td><td>${c.number}</td>
              <td class="${c.state === 'expired' ? 'bad' : c.state === 'soon' ? 'warn-cell' : ''}">${prettyDate(c.expires_on)} <span class="note">${when(c)}</span></td>
              <td>${manage &&
              html`<form method="post" action="/certs/${c.id}/delete" class="inline">${csrfField(req)}<button class="link">Remove</button></form>`}</td>
            </tr>`,
          )}</tbody></table>`
        : html`<p class="muted">Nothing on file yet.</p>`}
      ${manage &&
      html`<form method="post" action="/certs" class="card" style="margin-top:20px">
        ${csrfField(req)}
        <h2 style="margin-top:0">Add a certificate or license</h2>
        <label for="store">Store</label>
        <select id="store" name="store">${stores.map((s) => html`<option value="${s.id}" ${Number(form.store) === s.id && 'selected'}>${s.number} ${s.town}</option>`)}</select>
        <label for="kind">Type</label>
        <select id="kind" name="kind">${Object.entries(CERT_KINDS).map(([k, v]) => html`<option value="${k}" ${form.kind === k && 'selected'}>${v}</option>`)}</select>
        <label for="holder">Name <span class="note">(the manager, or the license holder)</span></label>
        <input type="text" id="holder" name="holder" value="${form.holder}" maxlength="120">
        <label for="number">Certificate or license number</label>
        <input type="text" id="number" name="number" value="${form.number}" maxlength="60">
        <label for="expires_on">Expires</label>
        <input type="date" id="expires_on" name="expires_on" value="${form.expires_on}" required>
        <button>Add</button>
        <p class="note">When someone renews, add the new one and remove the old one.</p>
      </form>`}`;
    return layout(req, { title: 'Certificates', body, flash });
  };

  r.get('/', (req, res) => res.send(page(req)));

  r.post('/', (req, res) => {
    if (!can(req.user, 'certs.manage')) return res.status(403).send('Not allowed.');
    const form = {
      store: Number(req.body.store),
      kind: String(req.body.kind || ''),
      holder: String(req.body.holder || '').trim().slice(0, 120),
      number: String(req.body.number || '').trim().slice(0, 60),
      expires_on: String(req.body.expires_on || ''),
    };
    if (!canSeeStore(db, req.user, form.store)) return res.status(403).send('Not allowed.');
    if (!CERT_KINDS[form.kind] || !isDate(form.expires_on)) {
      return res.status(400).send(page(req, { form, flash: { type: 'error', text: 'Pick a type and an expiry date.' } }));
    }
    db.prepare('INSERT INTO certificates (store_id, kind, holder, number, expires_on) VALUES (?, ?, ?, ?, ?)').run(form.store, form.kind, form.holder, form.number, form.expires_on);
    res.redirect('/certs');
  });

  r.post('/:id/delete', (req, res) => {
    const c = db.prepare('SELECT * FROM certificates WHERE id = ?').get(Number(req.params.id));
    if (!c || !can(req.user, 'certs.manage') || !canSeeStore(db, req.user, c.store_id)) return res.status(404).send('Not found.');
    db.prepare('DELETE FROM certificates WHERE id = ?').run(c.id);
    res.redirect('/certs');
  });

  return r;
}
