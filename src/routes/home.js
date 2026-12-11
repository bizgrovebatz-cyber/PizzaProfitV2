import express from 'express';
import { storesFor, canSeeStore, can } from '../permissions.js';
import { today, addDays, prettyDate, periodFor, weekFor, eachDay, toDate } from '../calendar.js';
import { buildForecast, laborHours, totalLaborHours } from '../forecast.js';
import { METRICS, METRIC, RANKED, buildTable, formatValue, goalLabel, missingUploads, ranksFor, goalsByStore } from '../metrics.js';
import { dueList, actionItems, KIND, typeLabel, rowScore } from '../visits.js';
import { cashAlerts, certAlerts, certificates, certStatus, CERT_KINDS } from '../alerts.js';
import { metricsTable } from './metrics.js';
import { html, layout } from '../views.js';

const money = (v) => formatValue('money', v);
const pct = (v) => (v === null || v === undefined ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);
const weekday = (d) => toDate(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' });
const shortDay = (d) => toDate(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'numeric', day: 'numeric' });
const DOT_LABEL = { splh: 'SPLH', food_var: 'Food', extremes_pct: 'Ext', otd: 'OTD' };

function greeting(timeZone) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

// Yesterday for each store: sales against forecast, the four bonus metrics, and what needs attention.
export function storeSummaries(db, user, stores, todayDate) {
  const y = addDays(todayDate, -1);
  const fc = buildForecast(db, stores, { start: y, end: y }, todayDate);
  const table = buildTable(db, stores, { start: y, end: y });
  const due = can(user, 'audits.run') || can(user, 'audits.self') ? dueList(db, stores, todayDate) : [];
  const cash = cashAlerts(db, stores, todayDate, { days: 2 });
  return stores.map((store) => {
    const f = fc.rows.find((r) => r.store.id === store.id);
    const row = table.storeRows.find((r) => r.store.id === store.id);
    const d = due.find((x) => x.store.id === store.id);
    const badges = [];
    const c = cash.find((x) => x.store.id === store.id);
    if (c) badges.push({ tone: 'bad', text: `Cash ${c.amount < 0 ? '−' : '+'}$${Math.abs(Math.round(c.amount))}` });
    if (d?.state === 'overdue') badges.push({ tone: 'bad', text: d.lastDate ? 'Visit overdue' : 'Never visited' });
    else if (d?.state === 'due') badges.push({ tone: 'near', text: 'Visit due today' });
    if (d?.openItems) badges.push({ tone: 'near', text: `${d.openItems} action item${d.openItems === 1 ? '' : 's'}` });
    return {
      store,
      sales: f?.actual ?? null,
      forecast: f?.forecast ?? null,
      diff: f?.diff ?? null,
      row,
      dots: RANKED.map((m) => ({ key: m.key, label: DOT_LABEL[m.key], tone: row?.tone[m.key] || 'none', value: row?.hasData ? formatValue(METRIC[m.key].unit, row.values[m.key]) : '—' })),
      badges,
    };
  });
}

export const storeCard = (s) => html`<a class="store-card" href="/stores/${s.store.id}">
  <div class="top"><span class="town">${s.store.town}</span><span class="num">#${s.store.number}</span></div>
  <div>
    <div class="sales">${s.sales !== null ? money(s.sales) : '—'}</div>
    <div class="vs ${s.diff === null ? 'muted' : s.diff >= 0 ? 'up' : 'down'}">${s.sales !== null ? `${pct(s.diff)} vs forecast ${money(s.forecast)}` : 'No upload yet'}</div>
  </div>
  <div class="dots">${s.dots.map((d) => html`<div class="dot-row"><span class="dot ${d.tone}" aria-hidden="true"></span><span>${d.label}</span><strong>${d.value}</strong></div>`)}</div>
  <div class="badges">${s.badges.map((b) => html`<span class="badge ${b.tone}">${b.text}</span>`)}</div>
</a>`;

export function homeRoutes({ db, timeZone }) {
  const r = express.Router();

  // ----- Home: what needs attention, a card per store, yesterday's metrics
  r.get('/home', (req, res) => {
    const now = today(timeZone);
    const y = addDays(now, -1);
    const stores = storesFor(db, req.user);
    const summaries = storeSummaries(db, req.user, stores, now);
    const period = periodFor(now);
    const weekNo = Math.floor((weekFor(now).start < period.start ? 0 : (toDate(weekFor(now).start) - toDate(period.start)) / 864e5) / 7) + 1;

    const chips = [];
    for (const c of cashAlerts(db, stores, now, { days: 2 })) chips.push({ tone: 'bad', text: `${c.store.town} cash ${c.amount < 0 ? 'short' : 'over'} $${Math.abs(c.amount).toFixed(0)}`, href: `/stores/${c.store.id}` });
    if (can(req.user, 'audits.run')) {
      for (const d of dueList(db, stores, now).filter((x) => x.state === 'overdue')) {
        chips.push({ tone: 'bad', text: d.lastDate ? `${d.store.town} visit overdue ${-d.daysLeft} day${d.daysLeft === -1 ? '' : 's'}` : `${d.store.town} never visited`, href: '/visits' });
      }
    }
    if (can(req.user, 'events.approve') && stores.length) {
      const n = db.prepare(`SELECT COUNT(*) AS n FROM events WHERE status = 'pending' AND end_date >= ? AND store_id IN (${stores.map(() => '?').join(',')})`).get(now, ...stores.map((s) => s.id)).n;
      if (n) chips.push({ tone: 'near', text: `${n} event${n === 1 ? '' : 's'} waiting for approval`, href: '/events' });
    }
    if (can(req.user, 'data.upload')) {
      const missing = missingUploads(db, now);
      if (missing.length) chips.push({ tone: 'near', text: missing.length === 1 ? `${prettyDate(missing[0].day)} report missing` : `${missing.length} days of reports missing`, href: '/upload' });
    }
    for (const c of certAlerts(db, stores, now).expiring) {
      chips.push({ tone: c.state === 'expired' ? 'bad' : 'near', text: `${c.store.town} ${c.kind === 'cfpm' ? 'ServSafe' : 'license'} ${c.state === 'expired' ? 'expired' : `expires in ${c.daysLeft} days`}`, href: '/certs' });
    }

    const table = buildTable(db, stores, { start: y, end: y });
    const prev = buildTable(db, stores, { start: addDays(y, -7), end: addDays(y, -7) });
    let ranks = [];
    if (!can(req.user, 'metrics.viewOtherStores') && stores.length) {
      const everyone = buildTable(db, db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY number').all(), { start: y, end: y });
      ranks = stores.map((s) => ({ store: s, ranks: ranksFor(everyone, s.id) }));
    }
    const first = String(req.user.name || '').split(/\s+/)[0];

    const body = html`<div class="page-head">
        <div>
          <div class="sub">${weekday(now)}, ${toDate(now).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })} · Period ${period.period}, week ${weekNo}</div>
          <h1>${greeting(timeZone)}, ${first}</h1>
        </div>
        <div class="actions">
          ${can(req.user, 'data.upload') && html`<a class="button secondary" href="/upload">Upload Keys reports</a>`}
          ${can(req.user, 'audits.run') ? html`<a class="button" href="/visits">Start store visit</a>` : can(req.user, 'audits.self') && html`<a class="button" href="/visits">Self OA</a>`}
        </div>
      </div>
      ${chips.length > 0 && html`<section class="chips" aria-label="Needs attention">${chips.map((c) => html`<a class="chip ${c.tone}" href="${c.href}">${c.text}</a>`)}</section>`}
      ${stores.length === 0
        ? html`<p class="card">No stores are assigned to you yet. Ask the owner to add them to your login.</p>`
        : html`<section class="store-cards" aria-label="Stores">${summaries.map(storeCard)}</section>
          <section aria-label="Metrics">
            <div class="toolbar"><h2>Metrics · ${prettyDate(y)}</h2>
              <div class="seg"><a href="/metrics?view=day" class="on">Day</a><a href="/metrics?view=week">Week</a><a href="/metrics?view=period">Period</a></div>
            </div>
            ${metricsTable({ storeRows: table.storeRows, totals: table.totals, columns: METRICS.filter((m) => m.main), prevRows: prev.storeRows })}
            ${ranks.map((x) => html`<div class="card ranks" style="margin-top:14px"><strong>Where ${x.store.number} ranks</strong>
              <p>${x.ranks.map((k) => html`<span class="rank"><strong>${k.label}</strong> ${k.rank ? `#${k.rank} of ${k.of}` : 'no data'}</span>`)}</p></div>`)}
            <p class="legend"><span class="good">Green</span> meets the goal, <span class="near">amber</span> is within 5%, <span class="bad">red</span> misses it, grey has no goal.
              Arrows compare with last ${weekday(y)}. <a href="/metrics?view=day&amp;cols=all">More columns</a></p>
          </section>`}`;
    res.send(layout(req, { title: 'Home', body }));
  });

  // ----- Stores: the cards, then one page per store
  r.get('/stores', (req, res) => {
    const stores = storesFor(db, req.user);
    const body = html`<h1>Stores</h1>
      ${stores.length ? html`<section class="store-cards">${storeSummaries(db, req.user, stores, today(timeZone)).map(storeCard)}</section>` : html`<p class="card">No stores are assigned to you yet.</p>`}
      ${can(req.user, 'stores.manage') && html`<p class="note"><a href="/admin/stores">Add or edit stores</a></p>`}`;
    res.send(layout(req, { title: 'Stores', body }));
  });

  r.get('/stores/:id', (req, res) => {
    const store = db.prepare('SELECT * FROM stores WHERE id = ?').get(Number(req.params.id));
    if (!store || !canSeeStore(db, req.user, store.id)) return res.status(404).send(layout(req, { title: 'Not found', body: html`<p>Store not found.</p>` }));
    const now = today(timeZone);
    const y = addDays(now, -1);
    const [sum] = storeSummaries(db, req.user, [store], now);
    const lastWeek = buildTable(db, [store], { start: addDays(y, -7), end: addDays(y, -7) }).storeRows[0];
    const row = sum.row;
    const goals = goalsByStore(db).get(store.id) || {};
    const dayName = weekday(addDays(y, -7)).slice(0, 3);

    const tile = (key, label) => {
      const m = METRIC[key];
      const v = row?.values[key];
      const before = lastWeek?.values[key];
      const arrow = typeof v === 'number' && typeof before === 'number' && Math.abs(v - before) > 1e-9 ? (v > before ? ' ▲' : ' ▼') : '';
      const goal = goalLabel(key, goals[key]);
      return { label: goal ? `${label} (${goal})` : label, v: row?.hasData ? formatValue(m.unit, v) + arrow : '—', sub: typeof before === 'number' ? `last ${dayName} ${formatValue(m.unit, before)}` : '', tone: row?.tone[key] || '' };
    };
    const cash = row?.values.cash_os;
    const cashTone = typeof cash === 'number' ? (Math.abs(cash) > (Number(db.prepare("SELECT value FROM settings WHERE key = 'cash_os_limit'").get()?.value) || 50) ? 'bad' : 'good') : '';
    const tiles = [
      { label: 'Sales vs forecast', v: sum.sales !== null ? money(sum.sales) : '—', sub: sum.sales !== null ? `${pct(sum.diff)} vs ${money(sum.forecast)}` : 'no upload yet', tone: sum.diff === null ? '' : sum.diff >= 0 ? 'good' : 'bad' },
      tile('splh', 'SPLH'),
      tile('food_var', 'Food variance'),
      tile('extremes_pct', 'Extremes'),
      tile('otd', 'OTD'),
      { label: 'Cash over/short', v: typeof cash === 'number' ? formatValue('money2', cash) : '—', sub: '', tone: cashTone },
    ];

    // Next week's forecast with its adjustments and labor hours.
    const nextWeek = weekFor(addDays(now, 7));
    const fc = buildForecast(db, [store], nextWeek, now).rows[0];
    const pending = db.prepare("SELECT * FROM events WHERE store_id = ? AND status = 'pending' AND start_date <= ? AND end_date >= ?").all(store.id, nextWeek.end, nextWeek.start);
    const splhGoal = goals.splh;
    const items = actionItems(db, store.id);
    const lastVisit = db.prepare("SELECT * FROM visits WHERE store_id = ? AND kind = 'dm' AND status = 'done' ORDER BY visit_date DESC, id DESC LIMIT 1").get(store.id);
    const lastSelf = db.prepare("SELECT * FROM visits WHERE store_id = ? AND kind = 'self' AND status = 'done' ORDER BY visit_date DESC, id DESC LIMIT 1").get(store.id);
    const due = dueList(db, [store], now)[0];
    const certs = certificates(db, [store]).map((c) => ({ ...c, ...certStatus(c, now) }));
    const note = can(req.user, 'notes.gm') && db.prepare('SELECT * FROM gm_notes WHERE store_id = ? ORDER BY id DESC LIMIT 1').get(store.id);

    const body = html`<div class="page-head">
        <div>
          <a href="/stores" class="sub">‹ All stores</a>
          <h1>${store.number} ${store.town}</h1>
          <div class="sub">${prettyDate(y)}${store.forecast_recent_only ? ' · Forecast uses recent weeks only' : ''}</div>
        </div>
        <div class="actions">
          ${can(req.user, 'audits.run') ? html`<a class="button" href="/visits">Start visit</a>` : can(req.user, 'audits.self') && html`<a class="button" href="/visits">Self OA</a>`}
        </div>
      </div>
      <section class="tiles" aria-label="Yesterday">${tiles.map((t) => html`<div class="tile ${t.tone}"><div class="label">${t.label}</div><div class="v">${t.v}</div><div class="sub">${t.sub}</div></div>`)}</section>

      <section class="card" id="forecast" aria-label="Next week">
        <div class="toolbar"><h2 style="flex:1 1 auto">Next week: forecast and labor to schedule</h2>
          <span class="note">${splhGoal ? `Labor hours = forecast ÷ ${formatValue('money', splhGoal)} SPLH goal` : 'Set an SPLH goal to see labor hours'}</span></div>
        <div class="table-wrap"><table class="metrics">
          <thead><tr><th>Day</th><th class="num">Base forecast</th><th>Adjustments</th><th class="num">Final forecast</th><th class="num">Hours to schedule</th></tr></thead>
          <tbody>${fc.days.map((d) => {
            const waiting = pending.filter((e) => e.start_date <= d.date && e.end_date >= d.date);
            const h = laborHours(d.forecast, splhGoal);
            return html`<tr>
              <th scope="row">${shortDay(d.date)}</th>
              <td class="num">${money(d.base)}</td>
              <td>${d.events.map((e) => html`<span class="pill good">${e.title} ${pct(e.pct)} · approved</span> `)}${waiting.map((e) => html`<span class="pill near">${e.title} ${pct(e.pct)} · needs approval</span> `)}${!d.events.length && !waiting.length && html`<span class="muted">None</span>`}</td>
              <td class="num">${money(d.forecast)}</td>
              <td class="num"><strong>${h === null ? '—' : h}</strong></td>
            </tr>`;
          })}</tbody>
          <tfoot><tr>
            <th scope="row">Week total</th>
            <td class="num">${money(fc.days.reduce((t, d) => t + (d.base || 0), 0))}</td>
            <td></td>
            <td class="num">${money(fc.days.reduce((t, d) => t + (d.forecast || 0), 0))}</td>
            <td class="num"><strong>${(() => { const t = totalLaborHours(fc.days.map((d) => d.forecast), splhGoal); return t === null ? '—' : `${t.toLocaleString('en-US')} hrs`; })()}</strong></td>
          </tr></tfoot>
        </table></div>
        <p class="note">${can(req.user, 'events.approve') && html`<a href="/events">Review events</a> · `}<a href="/forecast?view=week&amp;date=${nextWeek.start}">Full forecast</a> · <a href="/social">Coupon posts</a></p>
      </section>

      <div class="split">
        <section class="card" aria-label="Action items">
          <h2 style="margin-top:0">Open action items</h2>
          ${items.length
            ? html`<ul class="item-list">${items.map((a) => html`<li class="${a.status === 'fixed' ? 'near' : a.priority ? 'bad' : ''}"><span><strong>${a.title}</strong>${a.note && html` · ${a.note}`}</span><span>${a.status === 'fixed' ? 'GM says fixed' : 'Open'}</span></li>`)}</ul>`
            : html`<p class="muted">None open.</p>`}
        </section>
        <section class="card" aria-label="Visits, certificates and notes">
          <h2 style="margin-top:0">Visits, certificates, notes</h2>
          <p>${lastVisit ? html`Last visit ${prettyDate(lastVisit.visit_date)} · <a href="/visits/${lastVisit.id}"><strong>${typeLabel(lastVisit)}, ${rowScore(lastVisit)}</strong></a>` : 'No DM visit yet'}${due?.due ? ` · next due ${prettyDate(due.due)}` : ''}</p>
          ${lastSelf && html`<p>Last ${typeLabel(lastSelf)} ${prettyDate(lastSelf.visit_date)} · ${rowScore(lastSelf)}</p>`}
          ${certs.map((c) => html`<p class="${c.state === 'expired' ? 'bad-text' : ''}" style="${c.state === 'soon' ? 'color:var(--near)' : ''}">${CERT_KINDS[c.kind]}${c.holder ? ` (${c.holder})` : ''} ${c.state === 'expired' ? 'expired' : 'expires'} ${prettyDate(c.expires_on)}${c.state === 'soon' ? ` · ${c.daysLeft} days` : ''}</p>`)}
          ${!certs.length && html`<p class="muted">No certificates on file. <a href="/certs">Add them</a></p>`}
          ${note && html`<p class="muted">Private GM note, ${note.created_at.slice(0, 10)}: ${note.body.length > 140 ? `${note.body.slice(0, 140)}…` : note.body} <a href="/notes?store=${store.id}">All notes</a></p>`}
        </section>
      </div>`;
    res.send(layout(req, { title: `${store.number} ${store.town}`, body }));
  });

  // ----- Settings: everything that isn't a main tab
  r.get('/settings', (req, res) => {
    const u = req.user;
    const links = [
      can(u, 'data.upload') && ['/upload', 'Upload reports', 'Pulse Keys Summary and Keys Costs files'],
      can(u, 'goals.manage') && ['/admin/goals', 'Goals', 'Green, amber and red, and the cash alert'],
      ['/certs', 'Certificates', 'ServSafe managers and food licenses'],
      can(u, 'notes.gm') && ['/notes', 'GM notes', 'Private notes about each GM'],
      can(u, 'audits.manageForm') && ['/visits/form', 'Visit form', 'The OA form and report email'],
      can(u, 'users.manage') && ['/digest', 'Morning email', 'Who gets it, preview and test'],
      can(u, 'users.manage') && ['/admin/users', 'Logins', 'People, roles and stores'],
      can(u, 'stores.manage') && ['/admin/stores', 'Stores', 'Towns, store emails and map points'],
      ['/metrics', 'Metrics table', 'Any day, week or period'],
      ['/social', 'Marketing', 'Coupon posts and events'],
      ['/account/password', 'Your password', `${u.name} · signed in`],
    ].filter(Boolean);
    const body = html`<h1>Settings</h1>
      <div class="menu-grid">${links.map(([href, title, sub]) => html`<a href="${href}"><strong>${title}</strong><span>${sub}</span></a>`)}</div>
      <form method="post" action="/logout" style="margin-top:20px"><input type="hidden" name="_csrf" value="${req.session?.csrf}"><button class="secondary">Log out</button></form>`;
    res.send(layout(req, { title: 'Settings', body }));
  });

  return r;
}
