import express from 'express';
import { storesFor, can } from '../permissions.js';
import { today, addDays, isDate, prettyDate } from '../calendar.js';
import { transaction } from '../db.js';
import { runSearch, searchAvailable, searchRunning, getSetting } from '../eventSearch.js';
import { html, layout, csrfField } from '../views.js';
import { runWeather, weatherRunning } from '../weather.js';

const pctText = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(+(v * 100).toFixed(1))}%`;
const dates = (e) => (e.start_date === e.end_date ? prettyDate(e.start_date) : `${prettyDate(e.start_date)} to ${prettyDate(e.end_date)}`);
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '');

function readPct(v) {
  const n = Number(String(v ?? '').replace(/[%+\s]/g, '').replace('−', '-'));
  return Number.isFinite(n) && Math.abs(n) <= 100 ? n / 100 : null;
}

const marketingNav = (on) => html`<nav class="subnav" aria-label="Marketing"><a href="/social" class="${on === 'social' && 'on'}">Coupon posts</a><a href="/events" class="${on === 'events' && 'on'}">Events and weather</a></nav>`;

export function eventsRoutes({ db, timeZone, searchClient, weatherFetch }) {
  const r = express.Router();

  const weatherPanel = (req) => {
    if (!can(req.user, 'events.approve')) return '';
    const last = JSON.parse(getSetting(db, 'last_weather') || 'null');
    const when = last && new Date(last.at).toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return html`<div class="card">
      <p style="margin-top:0">Every morning the app checks the National Weather Service forecast for each town. Snow, ice, extreme cold
        and heavy rain show up here as suggestions with a percent you can change before approving.</p>
      ${weatherRunning()
        ? html`<p><strong>Checking the weather now.</strong> Refresh in a minute.</p>`
        : last && html`<p class="muted">Last check: ${when}, ${last.added} new.${last.errors?.length ? ` Problems: ${last.errors.join('; ')}` : ''}</p>`}
      <form method="post" action="/events/weather" class="inline">${csrfField(req)}<button class="secondary small" ${weatherRunning() && 'disabled'}>Check weather now</button></form>
    </div>`;
  };

  const searchPanel = (req) => {
    if (!searchClient && !searchAvailable()) {
      return html`<p class="flash warn">The automatic search is off. Add an ANTHROPIC_API_KEY setting where the app is hosted to turn it on.
        You can still add events by hand below.</p>`;
    }
    const last = JSON.parse(getSetting(db, 'last_search') || 'null');
    const when = last && new Date(last.at).toLocaleString('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return html`<div class="card">
      <p style="margin-top:0">Every Monday morning the app searches the web for each town’s events and nearby competitor deals for the week.
        What it finds waits here for you.</p>
      ${searchRunning()
        ? html`<p><strong>Searching now.</strong> This takes a few minutes. Refresh the page to see new events.</p>`
        : last && html`<p class="muted">Last search: ${when}, found ${last.added} new.${last.errors?.length ? ` Problems: ${last.errors.join('; ')}` : ''}</p>`}
      <form method="post" action="/events/search" class="inline">${csrfField(req)}<button class="secondary small" ${searchRunning() && 'disabled'}>Search again now</button></form>
    </div>`;
  };

  const page = (req, flash) => {
    const now = today(timeZone);
    const stores = storesFor(db, req.user);
    const ids = stores.map((s) => s.id);
    const approver = can(req.user, 'events.approve');
    const events = ids.length
      ? db
          .prepare(
            `SELECT e.*, s.number, s.town FROM events e JOIN stores s ON s.id = e.store_id
             WHERE e.store_id IN (${ids.map(() => '?').join(',')}) AND e.end_date >= ?
             ORDER BY e.start_date, s.number`,
          )
          .all(...ids, addDays(now, -1))
      : [];
    const byStatus = (st) => events.filter((e) => e.status === st);

    const row = (e) => html`<tr>
      <td>${dates(e)}</td>
      <td>${e.number} <span class="muted">${e.town}</span></td>
      <td><strong>${e.title}</strong>${e.kind === 'competitor' && html` <span class="tag">competitor</span>`}${e.found_by === 'weather' && html` <span class="tag">weather</span>`}
        ${e.details && html`<div class="note">${e.details}</div>`}
        ${safeUrl(e.source_url) && html`<div class="note"><a href="${safeUrl(e.source_url)}" target="_blank" rel="noopener noreferrer">source</a></div>`}</td>
      ${approver
        ? html`<td>
            <form method="post" action="/events/${e.id}" class="inline evform">
              ${csrfField(req)}
              <input type="text" name="pct" value="${+(e.pct * 100).toFixed(1)}" inputmode="decimal" aria-label="Percent change" class="goal-input"> %
              ${e.status !== 'approved' && html`<button name="action" value="approve" class="small">Approve</button>`}
              ${e.status === 'approved' && html`<button name="action" value="approve" class="secondary small">Save %</button>`}
              ${e.status !== 'dismissed' && html`<button name="action" value="dismiss" class="secondary small">Dismiss</button>`}
              ${e.status === 'dismissed' && html`<button name="action" value="pending" class="secondary small">Bring back</button>`}
            </form>
            ${e.suggested_pct !== e.pct && html`<div class="note">suggested ${pctText(e.suggested_pct)}</div>`}
          </td>`
        : html`<td class="num">${pctText(e.pct)}</td>`}
    </tr>`;

    const table = (list, empty) =>
      list.length
        ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Store</th><th>What</th><th>${approver ? 'Change to forecast' : 'Change'}</th></tr></thead>
            <tbody>${list.map(row)}</tbody></table></div>`
        : html`<p class="muted">${empty}</p>`;

    return layout(req, {
      title: 'Events',
      flash,
      body: html`${marketingNav('events')}<h1>Local events and competitor deals</h1>
      <p>Events can make a store busier (a home game or homecoming) or slower (everyone’s at the fair). Only approved events change the forecast,
        by the percent shown for each store.</p>
      ${approver && searchPanel(req)}
      ${weatherPanel(req)}
      ${approver && html`<h2>Waiting for you</h2>${table(byStatus('pending'), 'Nothing to review.')}`}
      <h2>Approved</h2>${table(byStatus('approved'), 'No approved events coming up.')}
      ${approver &&
      html`<details><summary>Dismissed (${byStatus('dismissed').length})</summary>${table(byStatus('dismissed'), 'None.')}</details>
      <form method="post" action="/events" class="card" style="margin-top:20px">
        ${csrfField(req)}
        <h2 style="margin-top:0">Add an event</h2>
        <label for="title">What’s happening</label>
        <input type="text" id="title" name="title" required maxlength="200">
        <label for="start">First day</label>
        <input type="date" id="start" name="start" required min="${now}">
        <label for="end">Last day (leave empty for one day)</label>
        <input type="date" id="end" name="end" min="${now}">
        <label for="pct">Change to sales, in percent (for example 15 for busier, −10 for slower)</label>
        <input type="text" id="pct" name="pct" required inputmode="decimal">
        <label>Stores it affects</label>
        <div class="checks">${stores.map((s) => html`<label><input type="checkbox" name="stores" value="${s.id}"> ${s.number} ${s.town}</label>`)}</div>
        <div class="checks"><label><input type="checkbox" name="kind" value="competitor"> This is a competitor deal</label></div>
        <button>Add and approve</button>
      </form>`}`,
    });
  };

  r.get('/', (req, res) => {
    const msgs = { added: 'Event added and approved.', saved: 'Saved.', searching: 'Search started.' };
    res.send(page(req, msgs[req.query.msg] && { type: 'ok', text: msgs[req.query.msg] }));
  });

  r.post('/', (req, res) => {
    if (!can(req.user, 'events.approve')) return res.status(403).send('Not allowed.');
    const title = String(req.body.title || '').trim().slice(0, 200);
    const start = String(req.body.start || '');
    const end = String(req.body.end || '') || start;
    const pct = readPct(req.body.pct);
    const allowed = new Set(storesFor(db, req.user).map((s) => s.id));
    const storeIds = [].concat(req.body.stores || []).map(Number).filter((id) => allowed.has(id));
    let error = null;
    if (!title) error = 'Say what’s happening.';
    else if (!isDate(start) || !isDate(end) || end < start) error = 'Check the dates.';
    else if (pct === null) error = 'Enter the change as a percent, like 15 or −10.';
    else if (!storeIds.length) error = 'Pick at least one store.';
    if (error) return res.status(400).send(page(req, { type: 'error', text: error }));
    const kind = req.body.kind === 'competitor' ? 'competitor' : 'event';
    transaction(db, () => {
      const ins = db.prepare(
        `INSERT INTO events (store_id, kind, title, start_date, end_date, suggested_pct, pct, status, found_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 'manual')`,
      );
      for (const id of storeIds) ins.run(id, kind, title, start, end, pct, pct);
    });
    res.redirect('/events?msg=added');
  });

  r.post('/weather', async (req, res) => {
    if (!can(req.user, 'events.approve')) return res.status(403).send('Not allowed.');
    const run = runWeather(db, { fetchFn: weatherFetch, timeZone });
    if (weatherFetch) await run; // tests wait for it
    else run.catch((err) => console.error('weather:', err.message));
    res.redirect('/events');
  });

  r.post('/search', (req, res) => {
    if (!can(req.user, 'events.approve')) return res.status(403).send('Not allowed.');
    if (!searchClient && !searchAvailable()) return res.redirect('/events');
    runSearch(db, { client: searchClient, timeZone });
    res.redirect('/events?msg=searching');
  });

  r.post('/:id', (req, res) => {
    if (!can(req.user, 'events.approve')) return res.status(403).send('Not allowed.');
    const event = db.prepare('SELECT * FROM events WHERE id = ?').get(Number(req.params.id));
    if (!event || !storesFor(db, req.user).some((s) => s.id === event.store_id)) return res.status(404).send('Event not found.');
    const status = { approve: 'approved', dismiss: 'dismissed', pending: 'pending' }[req.body.action];
    if (!status) return res.status(400).send('Unknown action.');
    const pct = readPct(req.body.pct);
    if (pct === null) return res.status(400).send(page(req, { type: 'error', text: 'Enter the change as a percent, like 15 or −10.' }));
    db.prepare('UPDATE events SET status = ?, pct = ? WHERE id = ?').run(status, pct, event.id);
    res.redirect('/events?msg=saved');
  });

  return r;
}
