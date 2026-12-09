import express from 'express';
import { storesFor, can, ROLES } from '../permissions.js';
import { html, layout } from '../views.js';

const MESSAGES = { password: 'Your password is saved.' };

export function homeRoutes({ db }) {
  const r = express.Router();

  r.get('/', (req, res) => {
    const stores = storesFor(db, req.user);
    const intro = {
      owner: 'You can see every store. The metrics table goes here next.',
      dm: 'These are your stores. Store visits and action items come in a later step.',
      gm: 'This is your store. Your daily numbers and forecast come in a later step.',
    }[req.user.role];
    res.send(
      layout(req, {
        title: 'Home',
        flash: MESSAGES[req.query.msg] && { type: 'ok', text: MESSAGES[req.query.msg] },
        body: html`<h1>Hi, ${req.user.name}</h1>
        <p>${ROLES[req.user.role]}. ${intro}</p>
        <h2>${stores.length === 1 ? 'Your store' : `Your stores (${stores.length})`}</h2>
        ${stores.length
          ? html`<table>
              <thead><tr><th>Store</th><th>Town</th><th>Area</th></tr></thead>
              <tbody>${stores.map((s) => html`<tr><td>${s.number}</td><td>${s.town}</td><td>${s.area}</td></tr>`)}</tbody>
            </table>`
          : html`<p class="card">No stores are assigned to you yet. Ask the owner to add them to your login.</p>`}
        ${can(req.user, 'users.manage') && html`<p><a href="/admin/users">Manage logins</a> · <a href="/admin/stores">Manage stores</a></p>`}`,
      }),
    );
  });

  return r;
}
