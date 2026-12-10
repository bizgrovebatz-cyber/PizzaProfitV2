import { addDays, daysBetween } from './calendar.js';
import { getSetting } from './visits.js';

// Cash over/short: a day counts when it's off by more than the limit either way.
export const DEFAULT_CASH_LIMIT = 50;
export const cashLimit = (db) => {
  const v = Number(getSetting(db, 'cash_os_limit'));
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_CASH_LIMIT;
};

export function cashAlerts(db, stores, todayDate, { days = 7 } = {}) {
  if (!stores.length) return [];
  const limit = cashLimit(db);
  const ids = stores.map((s) => s.id);
  const rows = db
    .prepare(
      `SELECT store_id, start_date, data FROM report_rows WHERE report = 'summary' AND start_date = end_date
       AND start_date >= ? AND start_date < ? AND store_id IN (${ids.map(() => '?').join(',')}) ORDER BY start_date DESC`,
    )
    .all(addDays(todayDate, -days), todayDate, ...ids);
  return rows
    .map((r) => ({ store: stores.find((s) => s.id === r.store_id), date: r.start_date, amount: JSON.parse(r.data).cash_os }))
    .filter((a) => typeof a.amount === 'number' && Math.abs(a.amount) > limit)
    .map((a) => ({ ...a, limit }));
}

// ServSafe manager certificates and food licenses.
export const CERT_KINDS = { cfpm: 'ServSafe manager (CFPM)', license: 'Food license' };
export const WARN_DAYS = 60;

export function certificates(db, stores) {
  if (!stores.length) return [];
  const ids = stores.map((s) => s.id);
  return db
    .prepare(`SELECT * FROM certificates WHERE store_id IN (${ids.map(() => '?').join(',')}) ORDER BY expires_on, id`)
    .all(...ids)
    .map((c) => ({ ...c, store: stores.find((s) => s.id === c.store_id) }));
}

export function certStatus(cert, todayDate) {
  const daysLeft = daysBetween(todayDate, cert.expires_on);
  return { daysLeft, state: daysLeft < 0 ? 'expired' : daysLeft <= WARN_DAYS ? 'soon' : 'ok' };
}

// Certificates expired or expiring within 60 days, plus stores with no CFPM or license on file.
export function certAlerts(db, stores, todayDate) {
  const certs = certificates(db, stores).map((c) => ({ ...c, ...certStatus(c, todayDate) }));
  const expiring = certs.filter((c) => c.state !== 'ok');
  const missing = [];
  for (const s of stores) {
    for (const kind of Object.keys(CERT_KINDS)) {
      if (!certs.some((c) => c.store_id === s.id && c.kind === kind && c.state !== 'expired')) missing.push({ store: s, kind });
    }
  }
  return { expiring, missing };
}
