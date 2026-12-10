import express from 'express';
import { storesFor, can } from '../permissions.js';
import { rangeFor, shiftRange, prettyRange, prettyDate, today, addDays, isDate } from '../calendar.js';
import { dueList } from '../visits.js';
import { cashAlerts, certAlerts, CERT_KINDS } from '../alerts.js';
import { METRICS, buildTable, formatValue, goalLabel, missingUploads, ranksFor } from '../metrics.js';
import { html, layout } from '../views.js';

const VIEWS = { day: 'Day', week: 'Week', period: 'Period' };

// ▲ or ▼ against the same day (or week) a week earlier.
function trend(now, before) {
  if (typeof now !== 'number' || typeof before !== 'number' || Math.abs(now - before) < 1e-9) return '';
  return html`<span class="trend" title="vs a week earlier">${now > before ? '▲' : '▼'}</span>`;
}

// The metrics table, also used on the home screen.
export function metricsTable({ storeRows, totals, columns, prevRows = [] }) {
  const cell = (row, m) => {
    const v = row.values[m.key];
    const tone = row.tone?.[m.key] ?? row.status[m.key];
    const goal = goalLabel(m.key, row.goals[m.key]);
    const title = goal ? `Goal: ${goal}` : 'No goal set';
    const before = prevRows.find((p) => p.store.id === row.store.id)?.values[m.key];
    return html`<td class="num ${tone || 'none'}" title="${title}">${formatValue(m.unit, v)}${m.main && trend(v, before)}</td>`;
  };
  return html`<div class="table-wrap"><table class="metrics">
    <thead><tr><th>Store</th>${columns.map((m) => html`<th class="num">${m.label}</th>`)}</tr></thead>
    <tbody>
    ${storeRows.map(
      (row) => html`<tr>
        <th scope="row"><a href="/stores/${row.store.id}">${row.store.number}</a> <span class="muted">${row.store.town}</span>
          ${!row.hasData
            ? html`<div class="note bad-text">missing</div>`
            : row.missingNote && html`<div class="note">${row.missingNote}</div>`}
        </th>
        ${row.hasData ? columns.map((m) => cell(row, m)) : columns.map(() => html`<td class="num none">—</td>`)}
      </tr>`,
    )}
    </tbody>
    ${storeRows.length > 1 &&
    html`<tfoot><tr><th scope="row">All stores</th>${columns.map((m) => html`<td class="num">${formatValue(m.unit, totals[m.key])}</td>`)}</tr></tfoot>`}
  </table></div>`;
}

export function metricsRoutes({ db, timeZone }) {
  const r = express.Router();

  r.get('/', (req, res) => {
    const yesterday = addDays(today(timeZone), -1);
    const view = VIEWS[req.query.view] ? req.query.view : 'day';
    const date = isDate(req.query.date) ? req.query.date : yesterday;
    const all = req.query.cols === 'all';
    const range = rangeFor(view, date);
    const stores = storesFor(db, req.user);
    const { storeRows, totals } = buildTable(db, stores, range);
    const prevRows = view === 'period' ? [] : buildTable(db, stores, rangeFor(view, addDays(date, -7))).storeRows;
    const columns = METRICS.filter((m) => all || m.main);

    // Someone who can't see other stores' numbers sees only where their store ranks.
    let rankRows = [];
    if (!can(req.user, 'metrics.viewOtherStores') && stores.length) {
      const everyone = buildTable(db, db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY number').all(), range);
      rankRows = stores.map((s) => ({ store: s, ranks: ranksFor(everyone, s.id) }));
    }

    const link = (changes) => {
      const q = new URLSearchParams({ view, date, ...(all ? { cols: 'all' } : {}), ...changes });
      if (q.get('cols') !== 'all') q.delete('cols');
      return `/metrics?${q}`;
    };
    const prev = shiftRange(view, date, -1);
    const next = shiftRange(view, date, 1);
    const missing = can(req.user, 'data.upload') ? missingUploads(db, today(timeZone)) : [];
    const cash = cashAlerts(db, stores, today(timeZone));
    const certs = certAlerts(db, stores, today(timeZone)).expiring;
    const lateVisits = can(req.user, 'audits.run') ? dueList(db, storesFor(db, req.user), today(timeZone)).filter((d) => d.state !== 'ok') : [];

    const body = html`
      <div class="toolbar">
        <h1>${prettyRange(view, range)}</h1>
        <div class="seg">
          ${Object.entries(VIEWS).map(([k, label]) => html`<a href="${link({ view: k })}" class="${k === view && 'on'}">${label}</a>`)}
        </div>
        <div class="seg">
          <a href="${link({ date: prev })}" aria-label="Earlier">‹ Earlier</a>
          <a href="${link({ date: yesterday })}">Yesterday</a>
          ${next <= yesterday ? html`<a href="${link({ date: next })}" aria-label="Later">Later ›</a>` : html`<span class="off">Later ›</span>`}
        </div>
        <form method="get" action="/metrics" class="inline datepick">
          <input type="hidden" name="view" value="${view}">
          ${all && html`<input type="hidden" name="cols" value="all">`}
          <input type="date" name="date" value="${date}" max="${yesterday}" aria-label="Pick a date">
          <button class="secondary small">Go</button>
        </form>
      </div>

      ${cash.length > 0 &&
      html`<p class="flash error">Cash over/short beyond $${cash[0].limit}: ${cash.map((a) => `${a.store.number} on ${prettyDate(a.date)} (${a.amount < 0 ? '−' : '+'}$${Math.abs(a.amount).toFixed(2)})`).join(', ')}.</p>`}
      ${certs.length > 0 &&
      html`<p class="flash warn">Certificates: ${certs.map((c) => `${c.store.number} ${CERT_KINDS[c.kind]}${c.holder ? ` (${c.holder})` : ''} ${c.state === 'expired' ? 'expired' : `expires in ${c.daysLeft} days`}`).join(', ')}. <a href="/certs">Certificates</a></p>`}
      ${lateVisits.length > 0 &&
      html`<p class="flash error">Store visits due: ${lateVisits.map((d) => `${d.store.number} ${d.store.town}${d.state === 'overdue' ? (d.lastDate ? ` (${-d.daysLeft} days late)` : ' (never visited)') : ' (today)'}`).join(', ')}. <a href="/visits">Store visits</a></p>`}
      ${missing.length > 0 &&
      html`<p class="flash warn">Still needed: ${missing.slice(0, 6).map(
        (m, i) => html`${i ? ', ' : ''}${prettyDate(m.day)} (${m.reports.map((x) => (x === 'summary' ? 'Summary' : 'Costs')).join(' + ')})`,
      )}${missing.length > 6 ? ` and ${missing.length - 6} more days` : ''}. <a href="/upload">Upload reports</a></p>`}

      ${stores.length === 0
        ? html`<p class="card">No stores are assigned to you yet. Ask the owner to add them to your login.</p>`
        : html`${metricsTable({ storeRows, totals, columns, prevRows })}
        ${rankRows.map(
          (r) => html`<div class="card ranks"><h2 style="margin-top:0">Where ${r.store.number} ranks</h2>
            <p>${r.ranks.map((x) => html`<span class="rank"><strong>${x.label}</strong> ${x.rank ? `#${x.rank} of ${x.of}` : 'no data'}</span>`)}</p>
            <p class="note">Among the stores with numbers for this ${view}. #1 is best.</p></div>`,
        )}
        <p class="legend"><span class="good">Green</span> meets the store’s goal, <span class="near">amber</span> is within 5% of it,
          <span class="bad">red</span> misses it, grey has no goal. ${view !== 'period' ? `Arrows compare with the same ${view} a week earlier. ` : ''}Hover over a number to see its goal.
          <a href="${link({ cols: all ? '' : 'all' })}">${all ? 'Show fewer columns' : 'Show all columns'}</a>
          ${can(req.user, 'goals.manage') && html` · <a href="/admin/goals">Edit goals</a>`}</p>`}
    `;
    const flash = req.query.msg === 'password' && { type: 'ok', text: 'Your password is saved.' };
    res.send(layout(req, { title: 'Metrics', body, flash }));
  });

  return r;
}
