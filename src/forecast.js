import { addDays, eachDay, weekFor, toDate } from './calendar.js';

// How the sales forecast works, for one store and one day D:
//
// 1. Cutoff. The forecast only uses sales from before D's week starts (Monday), or before today if
//    that is earlier. So a week's forecast is fixed once the week begins, and comparing it with
//    actual sales is fair.
// 2. Recent trend. The average sales on the same weekday over the 4 weeks before the cutoff.
//    If fewer than 2 of those days were uploaded, the average of every uploaded day in those 4 weeks.
// 3. Last year (PCYA). When sales from the same weekday a year earlier (D minus 364 days) are known,
//    take them, grow them by the PCYA of the 4 weeks before the cutoff, and average that with step 2.
//    Stores marked "recent weeks only" (Carroll, until it has a normal year behind it) skip this.
// 4. Events. Each approved event that day changes the forecast by its percent.

export const WINDOW_DAYS = 28;

const weekday = (d) => toDate(d).getUTCDay();

function loadDailySales(db, storeIds, start, end) {
  if (!storeIds.length) return new Map();
  const marks = storeIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT store_id, start_date, data FROM report_rows
       WHERE report = 'summary' AND start_date = end_date AND store_id IN (${marks}) AND start_date BETWEEN ? AND ?`,
    )
    .all(...storeIds, start, end);
  const out = new Map(); // store_id -> Map(date -> { sales, pcya })
  for (const r of rows) {
    const d = JSON.parse(r.data);
    if (d.sales === null || d.sales === undefined) continue;
    if (!out.has(r.store_id)) out.set(r.store_id, new Map());
    out.get(r.store_id).set(r.start_date, { sales: d.sales, pcya: d.pcya });
  }
  return out;
}

function loadApprovedEvents(db, storeIds, start, end) {
  if (!storeIds.length) return [];
  const marks = storeIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT * FROM events WHERE status = 'approved' AND store_id IN (${marks})
       AND start_date <= ? AND end_date >= ? ORDER BY start_date`,
    )
    .all(...storeIds, end, start);
}

export function forecastDay({ sales, store, date, todayDate, events = [] }) {
  const cutoff = [weekFor(date).start, todayDate].sort()[0];
  const windowDays = eachDay(addDays(cutoff, -WINDOW_DAYS), addDays(cutoff, -1));
  const known = windowDays.filter((d) => sales.has(d));
  const sameWeekday = known.filter((d) => weekday(d) === weekday(date));
  const pool = sameWeekday.length >= 2 ? sameWeekday : known;
  if (!pool.length) return null;
  const recent = pool.reduce((a, d) => a + sales.get(d).sales, 0) / pool.length;

  let base = recent;
  let method = 'recent';
  const lastYear = sales.get(addDays(date, -364));
  if (!store.forecast_recent_only && lastYear) {
    let now = 0;
    let before = 0;
    for (const d of known) {
      const { sales: s, pcya } = sales.get(d);
      if (pcya === null || pcya === undefined || pcya <= -1) continue;
      now += s;
      before += s / (1 + pcya);
    }
    if (before > 0) {
      base = (recent + lastYear.sales * (now / before)) / 2;
      method = 'recent+pcya';
    }
  }

  const todays = events.filter((e) => e.start_date <= date && e.end_date >= date);
  const pct = todays.reduce((a, e) => a + e.pct, 0);
  return { date, base, value: base * (1 + pct), method, eventPct: pct, events: todays };
}

// Forecast and actual sales for each store and day in the range, plus totals.
export function buildForecast(db, stores, { start, end }, todayDate) {
  const ids = stores.map((s) => s.id);
  const sales = loadDailySales(db, ids, addDays(start, -364 - WINDOW_DAYS), end);
  const events = loadApprovedEvents(db, ids, start, end);
  const days = eachDay(start, end);
  const rows = stores.map((store) => {
    const mine = sales.get(store.id) || new Map();
    const myEvents = events.filter((e) => e.store_id === store.id);
    const byDay = days.map((date) => {
      const f = forecastDay({ sales: mine, store, date, todayDate, events: myEvents });
      const actual = date < todayDate ? mine.get(date)?.sales ?? null : null;
      return { date, forecast: f?.value ?? null, base: f?.base ?? null, method: f?.method, eventPct: f?.eventPct ?? 0, events: f?.events ?? [], actual };
    });
    return { store, days: byDay, ...totalsFor(byDay) };
  });
  const combinedDays = days.map((date, i) => {
    const cells = rows.map((r) => r.days[i]);
    const forecast = cells.every((c) => c.forecast !== null) ? cells.reduce((a, c) => a + c.forecast, 0) : null;
    const actual = cells.every((c) => c.actual !== null) ? cells.reduce((a, c) => a + c.actual, 0) : null;
    return { date, forecast, actual, events: cells.flatMap((c) => c.events) };
  });
  return { rows, combined: { days: combinedDays, ...totalsFor(combinedDays) } };
}

// Totals for a set of days. Accuracy only counts days that have both a forecast and actual sales.
export function totalsFor(days) {
  const withForecast = days.filter((d) => d.forecast !== null);
  const compared = days.filter((d) => d.forecast !== null && d.actual !== null);
  const forecast = withForecast.length === days.length ? withForecast.reduce((a, d) => a + d.forecast, 0) : null;
  const comparedForecast = compared.reduce((a, d) => a + d.forecast, 0);
  const comparedActual = compared.reduce((a, d) => a + d.actual, 0);
  return {
    forecast,
    actual: compared.length ? comparedActual : null,
    comparedDays: compared.length,
    // How far actual sales landed from the forecast, as a percent of the forecast.
    diff: compared.length && comparedForecast ? comparedActual / comparedForecast - 1 : null,
  };
}

// Labor hours that hit the SPLH goal at the forecast sales.
export function laborHours(forecast, splhGoal) {
  if (!forecast || !splhGoal || splhGoal <= 0) return null;
  return Math.round((forecast / splhGoal) * 2) / 2;
}

// Hours for several days added up, day by day, so the total matches the daily numbers shown.
export function totalLaborHours(forecasts, splhGoal) {
  const each = forecasts.map((f) => laborHours(f, splhGoal)).filter((h) => h !== null);
  return each.length ? each.reduce((t, h) => t + h, 0) : null;
}
