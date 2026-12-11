import express from 'express';
import { storesFor, can } from '../permissions.js';
import { rangeFor, shiftRange, prettyRange, today, addDays, isDate, eachDay, toDate, periodFor, weekFor } from '../calendar.js';
import { buildForecast, totalsFor } from '../forecast.js';
import { formatValue, goalsByStore } from '../metrics.js';
import { laborHours, totalLaborHours } from '../forecast.js';
import { html, layout } from '../views.js';

const VIEWS = { day: 'Day', week: 'Week', period: 'Period' };
const money = (v) => formatValue('money', v);
const pct = (v) => (v === null || v === undefined ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);
const dayLabel = (d) => toDate(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'numeric', day: 'numeric' });

// A forecast with the actual sales under it once the day is over.
function cell(t, { strong } = {}) {
  const diffClass = t.diff === null ? '' : t.diff >= 0 ? 'up' : 'down';
  return html`<td class="num fc">
    <div class="${strong && 'strong'}">${money(t.forecast)}</div>
    ${t.actual !== null &&
    html`<div class="actual">${money(t.actual)} <span class="${diffClass}">${pct(t.diff)}</span>
      ${t.dayCount > 1 && t.comparedDays < t.dayCount && html`<span class="note" title="Actual sales and the difference cover only the days that have an upload">${t.comparedDays} of ${t.dayCount} days</span>`}</div>`}
    ${t.eventPct ? html`<div class="evt" title="${t.events.map((e) => `${e.title} (${pct(e.pct)})`).join(', ')}">event ${pct(t.eventPct)}</div>` : ''}
  </td>`;
}

export function forecastRoutes({ db, timeZone }) {
  const r = express.Router();

  r.get('/', (req, res) => {
    const now = today(timeZone);
    const view = VIEWS[req.query.view] ? req.query.view : 'week';
    const date = isDate(req.query.date) ? req.query.date : now;
    const range = rangeFor(view, date);
    const stores = storesFor(db, req.user);
    const { rows, combined } = buildForecast(db, stores, range, now);
    const latest = addDays(now, 7 * 6); // Look up to six weeks ahead.
    const next = shiftRange(view, date, 1);
    const link = (changes) => `/forecast?${new URLSearchParams({ view, date, ...changes })}`;

    // Columns: one per day for a day or week; one per week for a period.
    let groups;
    if (view === 'period') {
      groups = [];
      for (let d = range.start; d <= range.end; d = addDays(d, 7)) {
        const end = addDays(d, 6) > range.end ? range.end : addDays(d, 6);
        groups.push({ label: `Wk of ${dayLabel(d).split(', ')[1] ?? dayLabel(d)}`, days: eachDay(d, end) });
      }
    } else {
      groups = eachDay(range.start, range.end).map((d) => ({ label: dayLabel(d), days: [d], date: d }));
    }
    const groupTotals = (days) =>
      groups.map((g) => {
        const sel = days.filter((d) => g.days.includes(d.date));
        const t = totalsFor(sel);
        const events = sel.flatMap((d) => d.events);
        const eventPct = sel.length === 1 ? sel[0].eventPct ?? 0 : 0;
        return { ...t, events, eventPct, dayCount: g.days.length };
      });
    const showTotal = groups.length > 1;

    // Labor hours to schedule: forecast sales divided by the store's SPLH goal.
    const goals = goalsByStore(db);
    const showHours = (h) => (h === null ? '—' : h.toLocaleString('en-US', { maximumFractionDigits: 1 }));
    // A column's hours: each day's hours added up, so totals match the daily numbers.
    const hoursFor = (days, goal) => totalLaborHours(days.map((d) => d.forecast), goal);
    // The whole week the shown dates fall in, for the day view's week total.
    const week = view === 'day' ? weekFor(date) : null;
    const weekRows = week ? buildForecast(db, stores, week, now).rows : rows;
    const colTotals = groups.map((g) => rows.reduce((t, row) => t + (hoursFor(row.days.filter((d) => g.days.includes(d.date)), goals.get(row.store.id)?.splh) || 0), 0));
    const rowWeekHours = (row) => hoursFor(weekRows.find((w) => w.store.id === row.store.id)?.days || [], goals.get(row.store.id)?.splh);
    const allWeek = rows.reduce((t, row) => t + (rowWeekHours(row) || 0), 0);
    const totalLabel = view === 'period' ? 'Period total' : 'Week total';
    const laborTable = () => html`<h2 id="labor">Labor hours to schedule</h2>
      <div class="table-wrap"><table class="metrics forecast labor">
        <thead><tr><th>Store</th><th class="num">SPLH goal</th>${groups.map((g) => html`<th class="num">${g.label}</th>`)}<th class="num">${totalLabel}</th></tr></thead>
        <tbody>${rows.map((row) => {
          const goal = goals.get(row.store.id)?.splh;
          return html`<tr>
            <th scope="row">${row.store.number} <span class="muted">${row.store.town}</span></th>
            <td class="num">${goal ? formatValue('money2', goal) : html`<a href="/admin/goals" class="note">set a goal</a>`}</td>
            ${groups.map((g) => html`<td class="num">${showHours(hoursFor(row.days.filter((d) => g.days.includes(d.date)), goal))}</td>`)}
            <td class="num"><strong>${showHours(rowWeekHours(row))}</strong></td>
          </tr>`;
        })}</tbody>
        ${rows.length > 1 && html`<tfoot><tr><th scope="row">All stores</th><td></td>${colTotals.map((t) => html`<td class="num">${showHours(t || null)}</td>`)}<td class="num"><strong>${showHours(allWeek || null)}</strong></td></tr></tfoot>`}
      </table></div>
      <p class="legend">Hours = forecast sales ÷ the store’s SPLH goal, so hitting the forecast with these hours lands right on goal.
        ${view !== 'week' || date < addDays(now, 7) ? html`<a href="${link({ view: 'week', date: addDays(now, 7) })}#labor">See next week</a>` : ''}</p>`;

    const methodNote = rows.some((r) => r.days.some((d) => d.method === 'recent+pcya'))
      ? 'uses the last 4 weeks and last year’s sales (PCYA)'
      : 'uses the last 4 weeks; last year’s daily sales aren’t uploaded yet, so PCYA isn’t used';

    const body = html`
      <div class="toolbar">
        <h1>Forecast · ${prettyRange(view, range)}</h1>
        <div class="seg">
          ${Object.entries(VIEWS).map(([k, label]) => html`<a href="${link({ view: k })}" class="${k === view && 'on'}">${label}</a>`)}
        </div>
        <div class="seg">
          <a href="${link({ date: shiftRange(view, date, -1) })}">‹ Earlier</a>
          <a href="${link({ date: now })}">Today</a>
          ${next <= latest ? html`<a href="${link({ date: next })}">Later ›</a>` : html`<span class="off">Later ›</span>`}
        </div>
        <form method="get" action="/forecast" class="inline datepick">
          <input type="hidden" name="view" value="${view}">
          <input type="date" name="date" value="${date}" max="${latest}" aria-label="Pick a date">
          <button class="secondary small">Go</button>
        </form>
      </div>
      ${stores.length === 0
        ? html`<p class="card">No stores are assigned to you yet.</p>`
        : html`<div class="table-wrap"><table class="metrics forecast">
            <thead><tr><th>Store</th>${groups.map((g) => html`<th class="num ${g.date === now && 'today'}">${g.label}</th>`)}${showTotal && html`<th class="num">Total</th>`}</tr></thead>
            <tbody>
            ${rows.map(
              (row) => html`<tr>
                <th scope="row">${row.store.number} <span class="muted">${row.store.town}</span>
                  ${row.store.forecast_recent_only ? html`<div class="note">recent weeks only</div>` : ''}</th>
                ${groupTotals(row.days).map((t) => cell(t))}
                ${showTotal && cell({ ...row, dayCount: row.days.length }, { strong: true })}
              </tr>`,
            )}
            </tbody>
            ${rows.length > 1 &&
            html`<tfoot><tr><th scope="row">All stores</th>${groupTotals(combined.days).map((t) => cell({ ...t, eventPct: 0 }))}${showTotal && cell({ ...combined, dayCount: combined.days.length }, { strong: true })}</tr></tfoot>`}
          </table></div>
          ${laborTable()}
          <p class="legend">Big number: forecast sales. Under it, once the day is over: actual sales and how far they landed from the forecast.
            The forecast ${methodNote}, and approved events change it.
            ${can(req.user, 'events.approve') && html`<a href="/events">Review events</a>`}
            · Period ${periodFor(range.start).period} runs ${prettyRange('period', periodFor(range.start)).split(' · ')[1]}.</p>`}
    `;
    res.send(layout(req, { title: 'Forecast', body }));
  });

  return r;
}
