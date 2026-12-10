import nodemailer from 'nodemailer';
import { storesFor, can } from './permissions.js';
import { today, addDays, prettyDate } from './calendar.js';
import { buildForecast } from './forecast.js';
import { buildTable, formatValue, METRIC, RANKED } from './metrics.js';
import { dueList, actionItems, getSetting, setSetting } from './visits.js';
import { cashAlerts, certAlerts, CERT_KINDS } from './alerts.js';
import { html } from './views.js';

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || '');
const money = (v) => formatValue('money', v);
const pct = (v) => (v === null || v === undefined ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);

// Who gets the morning email, and where: owners and DMs get their stores, each GM their own store.
export function recipients(db) {
  const users = db.prepare('SELECT * FROM users WHERE active = 1 ORDER BY id').all();
  return users
    .map((user) => {
      const stores = storesFor(db, user);
      const to = isEmail(user.login) ? user.login : user.role === 'gm' && isEmail(stores[0]?.email) ? stores[0].email : null;
      return { user, stores, to };
    })
    .filter((r) => r.to && r.stores.length);
}

// The morning email for one person: yesterday against forecast and goals, today's forecast,
// late visits, open action items, cash over/short and expiring certificates.
export function buildDigest(db, user, todayDate) {
  const stores = storesFor(db, user);
  const y = addDays(todayDate, -1);
  const dm = can(user, 'audits.run');
  const yForecast = buildForecast(db, stores, { start: y, end: y }, todayDate);
  const tForecast = buildForecast(db, stores, { start: todayDate, end: todayDate }, todayDate);
  const table = buildTable(db, stores, { start: y, end: y });
  const due = dm ? dueList(db, stores, todayDate).filter((d) => d.state !== 'ok') : [];
  const items = stores.flatMap((s) => actionItems(db, s.id).map((a) => ({ ...a, store: s })));
  const cash = cashAlerts(db, stores, todayDate, { days: 2 });
  const certs = certAlerts(db, stores, todayDate).expiring;

  const storeLines = stores.map((store) => {
    const f = yForecast.rows.find((r) => r.store.id === store.id);
    const row = table.storeRows.find((r) => r.store.id === store.id);
    const tf = tForecast.rows.find((r) => r.store.id === store.id);
    const metrics = row?.hasData
      ? RANKED.map((m) => {
          const st = row.status[m.key];
          const mark = st === 'good' ? '✓' : st === 'bad' ? '✗' : '·';
          return `${mark} ${METRIC[m.key].label} ${formatValue(METRIC[m.key].unit, row.values[m.key])}`;
        }).join('   ')
      : 'No upload for yesterday yet.';
    const sales = f?.actual !== null && f?.actual !== undefined
      ? `${money(f.actual)} vs forecast ${money(f.forecast)} (${pct(f.diff)})`
      : `forecast was ${money(f?.forecast)}`;
    return { store, sales, metrics, today: tf?.forecast ?? null };
  });

  const subject = `${prettyDate(todayDate)}: ${stores.length === 1 ? `store ${stores[0].number}` : 'your stores'} yesterday${due.length ? `, ${due.length} visit${due.length === 1 ? '' : 's'} due` : ''}`;
  const lines = [`Good morning. Here's ${prettyDate(y)}.`, ''];
  for (const s of storeLines) {
    lines.push(`${s.store.number} ${s.store.town}: ${s.sales}`, `  ${s.metrics}`, `  Today's forecast: ${money(s.today)}`, '');
  }
  if (due.length) lines.push('Store visits due:', ...due.map((d) => `- ${d.store.number} ${d.store.town}: ${d.lastDate ? `last visit ${prettyDate(d.lastDate)}` : 'never visited'}`), '');
  if (items.length) lines.push(`Open action items (${items.length}):`, ...items.slice(0, 15).map((a) => `- ${a.store.number}: ${a.title}${a.status === 'fixed' ? ' (marked fixed)' : ''}`), ...(items.length > 15 ? [`  and ${items.length - 15} more`] : []), '');
  if (cash.length) lines.push(`Cash over/short beyond $${cash[0].limit}:`, ...cash.map((c) => `- ${c.store.number} ${prettyDate(c.date)}: ${c.amount < 0 ? '−' : '+'}$${Math.abs(c.amount).toFixed(2)}`), '');
  if (certs.length) lines.push('Certificates and licenses:', ...certs.map((c) => `- ${c.store.number} ${CERT_KINDS[c.kind]}${c.holder ? ` (${c.holder})` : ''}: ${c.state === 'expired' ? 'EXPIRED' : `expires ${prettyDate(c.expires_on)}`}`), '');

  const body = html`<div style="font-family:Arial,sans-serif;font-size:14px;color:#1d2329;max-width:640px">
    <p>Good morning. Here’s ${prettyDate(y)}.</p>
    ${storeLines.map(
      (s) => html`<div style="border:1px solid #dde1e6;border-radius:8px;padding:10px 14px;margin-bottom:10px">
        <strong>${s.store.number} ${s.store.town}</strong>: ${s.sales}<br>
        <span style="color:#66727e">${s.metrics}</span><br>Today’s forecast: ${money(s.today)}</div>`,
    )}
    ${due.length > 0 && html`<p style="color:#c62839"><strong>Store visits due:</strong> ${due.map((d) => `${d.store.number} ${d.store.town}`).join(', ')}</p>`}
    ${items.length > 0 && html`<p><strong>Open action items (${items.length}):</strong></p><ul>${items.slice(0, 15).map((a) => html`<li style="${a.priority ? 'color:#c62839' : ''}">${a.store.number}: ${a.title}${a.status === 'fixed' ? ' (marked fixed)' : ''}</li>`)}</ul>`}
    ${cash.length > 0 && html`<p style="color:#c62839"><strong>Cash over/short beyond $${cash[0].limit}:</strong> ${cash.map((c) => `${c.store.number} ${prettyDate(c.date)} ${c.amount < 0 ? '−' : '+'}$${Math.abs(c.amount).toFixed(2)}`).join(', ')}</p>`}
    ${certs.length > 0 && html`<p><strong>Certificates:</strong> ${certs.map((c) => `${c.store.number} ${CERT_KINDS[c.kind]} ${c.state === 'expired' ? 'EXPIRED' : `expires ${prettyDate(c.expires_on)}`}`).join(', ')}</p>`}
  </div>`;
  return { subject, text: lines.join('\n').trim(), html: String(body) };
}

export function mailerFromEnv(env = process.env) {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !env.MAIL_FROM) return null;
  const port = Number(env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } });
  return { send: (msg) => transport.sendMail({ from: env.MAIL_FROM, ...msg }) };
}

let sending = false;

export async function sendDigests(db, { mailer, timeZone, todayDate = today(timeZone), only } = {}) {
  if (sending) return null;
  sending = true;
  const sent = [];
  const errors = [];
  try {
    for (const r of recipients(db)) {
      if (only && r.user.id !== only) continue;
      try {
        const d = buildDigest(db, r.user, todayDate);
        await mailer.send({ to: r.to, subject: d.subject, text: d.text, html: d.html });
        sent.push(r.to);
      } catch (err) {
        errors.push(`${r.to}: ${err.message}`);
      }
    }
    if (!only) setSetting(db, 'last_digest', JSON.stringify({ date: todayDate, at: new Date().toISOString(), sent: sent.length, errors }));
    return { sent, errors };
  } finally {
    sending = false;
  }
}

// Sends the morning email once a day at 7 AM store time.
export function startDailyDigest(db, { mailer, timeZone, every = 5 * 60 * 1000 } = {}) {
  const tick = () => {
    const now = new Date();
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));
    const last = JSON.parse(getSetting(db, 'last_digest') || 'null');
    if (hour >= 7 && last?.date !== today(timeZone, now)) sendDigests(db, { mailer, timeZone }).catch((err) => console.error('digest:', err.message));
  };
  const timer = setInterval(tick, every);
  timer.unref();
  setTimeout(tick, 10000).unref();
  return timer;
}
