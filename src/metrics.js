import { eachDay, daysBetween, addDays } from './calendar.js';

// Every metric the table can show. `goal` says which way is good, for metrics that can have a goal:
//   below    the value must be under the goal (OTD under 16 min)
//   at_least the value must be the goal or more (SPLH of $51 or more)
//   within   the value must be within plus or minus the goal (Food Variance within ±0.8 pts)
// `unit` is how the number is shown and typed on the Goals page.
export const METRICS = [
  { key: 'sales', label: 'Sales', unit: 'money', main: true },
  { key: 'pcya', label: 'PCYA', unit: 'pct', main: true, goal: 'at_least' },
  { key: 'orders', label: 'Orders', unit: 'count', main: true },
  { key: 'food_var', label: 'Food Var', unit: 'pts', main: true, goal: 'within' },
  { key: 'labor_pct', label: 'Labor %', unit: 'pct', main: true, goal: 'below' },
  { key: 'splh', label: 'SPLH', unit: 'money2', main: true, goal: 'at_least' },
  { key: 'eadt', label: 'eADT', unit: 'min', main: true, goal: 'below' },
  { key: 'extremes_pct', label: 'Extremes', unit: 'pct', main: true, goal: 'below' },
  { key: 'otd', label: 'OTD', unit: 'min', main: true, goal: 'below' },
  { key: 'cash_os', label: 'Cash O/S', unit: 'money2', main: true },
  { key: 'orders_pcya', label: 'Orders PCYA', unit: 'pct', goal: 'at_least' },
  { key: 'food_pct', label: 'Food %', unit: 'pct', goal: 'below' },
  { key: 'labor_var', label: 'Labor Var', unit: 'pts', goal: 'within' },
  { key: 'fl_pct', label: 'Food + Labor %', unit: 'pct', goal: 'below' },
  { key: 'oplh', label: 'Orders / Labor Hr', unit: 'num', goal: 'at_least' },
  { key: 'singles_pct', label: 'Singles', unit: 'pct', goal: 'at_least' },
  { key: 'load_time', label: 'Load Time', unit: 'min', goal: 'below' },
  { key: 'wait_time', label: 'Wait Time', unit: 'min', goal: 'below' },
  { key: 'cdot_pct', label: 'cDOT %', unit: 'pct', goal: 'at_least' },
  { key: 'last_oa', label: 'Last OA', unit: 'num' },
];
export const METRIC = Object.fromEntries(METRICS.map((m) => [m.key, m]));

// The 2027 bonus goals. Store 0 means every store.
export const BONUS_GOALS = [
  { store: 0, metric: 'food_var', value: 0.008 },
  { store: 0, metric: 'extremes_pct', value: 0.075 },
  { store: 0, metric: 'otd', value: 16 },
  { store: '1712', metric: 'splh', value: 51 },
  { store: '1717', metric: 'splh', value: 52 },
  { store: '1731', metric: 'splh', value: 51 },
  { store: '1777', metric: 'splh', value: 52 },
  { store: '1785', metric: 'splh', value: 49 },
];

// Percent-style units are stored as decimals (0.075) and typed as percents (7.5).
const SCALE = { pct: 100, pts: 100 };
export const toDisplayUnits = (unit, v) => (v === null || v === undefined ? '' : +(v * (SCALE[unit] || 1)).toFixed(4));
export const fromDisplayUnits = (unit, v) => Number(v) / (SCALE[unit] || 1);

export function formatValue(unit, v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  switch (unit) {
    case 'money':
      return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
    case 'money2':
      return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'pct':
      return `${sign}${(a * 100).toFixed(1)}%`;
    case 'pts':
      return `${v < 0 ? '−' : '+'}${(a * 100).toFixed(2)}`;
    case 'min':
      return `${sign}${a.toFixed(1)}`;
    case 'count':
      return `${sign}${Math.round(a).toLocaleString('en-US')}`;
    default:
      return `${sign}${+a.toFixed(2)}`;
  }
}

export function goalStatus(metric, value, goal) {
  const kind = METRIC[metric]?.goal;
  if (!kind || goal === undefined || goal === null || value === null || value === undefined) return null;
  if (kind === 'below') return value < goal ? 'good' : 'bad';
  if (kind === 'at_least') return value >= goal - 1e-9 ? 'good' : 'bad';
  if (kind === 'within') return Math.abs(value) <= goal + 1e-9 ? 'good' : 'bad';
  return null;
}

// Like goalStatus, plus 'near' for a miss within 5% of the goal (shown amber).
export const NEAR_SHARE = 0.05;
export function goalTone(metric, value, goal) {
  const status = goalStatus(metric, value, goal);
  if (status !== 'bad') return status;
  const kind = METRIC[metric].goal;
  const size = Math.abs(goal);
  const off = kind === 'within' ? Math.abs(value) - size : kind === 'below' ? value - goal : goal - value;
  return off <= NEAR_SHARE * size + 1e-9 ? 'near' : 'bad';
}

export function goalLabel(metric, goal) {
  const m = METRIC[metric];
  if (!m?.goal || goal === undefined || goal === null) return '';
  const shown = m.unit === 'pts' ? `±${toDisplayUnits('pts', goal)} pts` : formatValue(m.unit, goal);
  return { below: `under ${shown}`, at_least: `${shown} or more`, within: `within ${shown}` }[m.goal];
}

// Goals for each store: a store's own goal wins over the every-store goal.
export function goalsByStore(db) {
  const out = new Map();
  const rows = db.prepare('SELECT store_id, metric, value FROM goals').all();
  const all = Object.fromEntries(rows.filter((r) => r.store_id === 0).map((r) => [r.metric, r.value]));
  for (const s of db.prepare('SELECT id FROM stores').all()) out.set(s.id, { ...all });
  for (const r of rows) if (r.store_id !== 0 && out.has(r.store_id)) out.get(r.store_id)[r.metric] = r.value;
  out.set(0, all);
  return out;
}

// Chooses which uploaded rows to use for a date range. Longer reports (a full week from Pulse)
// win over adding up days, and a report only counts if it fits inside the range.
// Days no report covers are "missing" and are left out of the numbers.
export function pickRows(rows, start, end) {
  const candidates = rows
    .filter((r) => r.start_date >= start && r.end_date <= end)
    .sort((a, b) => daysBetween(b.start_date, b.end_date) - daysBetween(a.start_date, a.end_date) || b.id - a.id);
  const covered = new Set();
  const picked = [];
  for (const r of candidates) {
    const days = eachDay(r.start_date, r.end_date);
    if (days.some((d) => covered.has(d))) continue;
    days.forEach((d) => covered.add(d));
    picked.push(r);
  }
  const missingDays = eachDay(start, end).filter((d) => !covered.has(d));
  return { picked, missingDays };
}

function weighted(rows, key, weightOf) {
  let total = 0;
  let weight = 0;
  for (const r of rows) {
    const v = r.data[key];
    const w = weightOf(r);
    if (v === null || v === undefined || !w) continue;
    total += v * w;
    weight += w;
  }
  return weight ? total / weight : null;
}

const sum = (rows, key) => {
  const vals = rows.map((r) => r.data[key]).filter((v) => v !== null && v !== undefined);
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
};

// Change versus last year for the combined rows, working out last year's figure from each row.
function combinedChange(rows, valueKey, changeKey) {
  let now = 0;
  let lastYear = 0;
  for (const r of rows) {
    const v = r.data[valueKey];
    const c = r.data[changeKey];
    if (v === null || v === undefined || c === null || c === undefined || c <= -1) return null;
    now += v;
    lastYear += v / (1 + c);
  }
  return lastYear ? now / lastYear - 1 : null;
}

// Adds up Keys Summary rows and Keys Costs rows into one set of numbers.
export function combine(summaryRows, costsRows) {
  const out = {};
  const bySales = (r) => r.data.sales;
  const byOrders = (r) => r.data.orders;
  if (summaryRows.length) {
    out.sales = sum(summaryRows, 'sales');
    out.orders = sum(summaryRows, 'orders');
    out.pcya = combinedChange(summaryRows, 'sales', 'pcya');
    out.orders_pcya = combinedChange(summaryRows, 'orders', 'orders_pcya');
    for (const k of ['food_pct', 'food_var', 'labor_pct', 'labor_var']) out[k] = weighted(summaryRows, k, bySales);
    for (const k of ['eadt', 'singles_pct', 'extremes_pct', 'load_time', 'wait_time', 'club_time', 'otd', 'cdot_pct', 'carside_otd']) {
      out[k] = weighted(summaryRows, k, byOrders);
    }
    out.cash_os = sum(summaryRows, 'cash_os');
    const latest = [...summaryRows].sort((a, b) => (a.end_date < b.end_date ? 1 : -1))[0];
    out.last_oa = latest.data.last_oa ?? null;
  }
  if (costsRows.length) {
    const hours = (r) => (r.data.splh ? r.data.sales / r.data.splh : 0);
    const totalSales = costsRows.reduce((a, r) => a + (r.data.splh ? r.data.sales : 0), 0);
    const totalHours = costsRows.reduce((a, r) => a + hours(r), 0);
    out.splh = totalHours ? totalSales / totalHours : null;
    out.oplh = weighted(costsRows, 'oplh', hours);
    out.fl_pct = weighted(costsRows, 'fl_pct', bySales);
    if (!summaryRows.length) {
      out.sales = sum(costsRows, 'sales');
      out.pcya = combinedChange(costsRows, 'sales', 'pcya');
      for (const k of ['food_pct', 'food_var', 'labor_pct', 'labor_var']) out[k] = weighted(costsRows, k, bySales);
    }
  }
  return out;
}

function loadRows(db, storeIds, start, end) {
  if (!storeIds.length) return [];
  const marks = storeIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT id, store_id, report, start_date, end_date, data FROM report_rows
       WHERE store_id IN (${marks}) AND start_date >= ? AND end_date <= ?`,
    )
    .all(...storeIds, start, end)
    .map((r) => ({ ...r, data: JSON.parse(r.data) }));
}

// Builds the metrics table for the given stores and date range.
export function buildTable(db, stores, { start, end }) {
  const rows = loadRows(db, stores.map((s) => s.id), start, end);
  const goals = goalsByStore(db);
  const days = daysBetween(start, end) + 1;
  const allSummary = [];
  const allCosts = [];
  const storeRows = stores.map((store) => {
    const mine = rows.filter((r) => r.store_id === store.id);
    const summary = pickRows(mine.filter((r) => r.report === 'summary'), start, end);
    const costs = pickRows(mine.filter((r) => r.report === 'costs'), start, end);
    allSummary.push(...summary.picked);
    allCosts.push(...costs.picked);
    const values = combine(summary.picked, costs.picked);
    const storeGoals = goals.get(store.id) || {};
    const status = Object.fromEntries(METRICS.map((m) => [m.key, goalStatus(m.key, values[m.key], storeGoals[m.key])]));
    const tone = Object.fromEntries(METRICS.map((m) => [m.key, goalTone(m.key, values[m.key], storeGoals[m.key])]));
    const missingDays = [...new Set([...summary.missingDays, ...costs.missingDays])].sort();
    const s = summary.missingDays.length;
    const c = costs.missingDays.length;
    const of = `of ${days} day${days === 1 ? '' : 's'}`;
    const missingNote =
      s === c
        ? s ? `missing ${s} ${of}` : ''
        : [s && `Summary missing ${s}`, c && `Costs missing ${c}`].filter(Boolean).join(', ') + ` ${of}`;
    return {
      store,
      values,
      status,
      tone,
      goals: storeGoals,
      missingDays,
      missingNote,
      hasData: summary.picked.length + costs.picked.length > 0,
      redCount: Object.values(status).filter((s) => s === 'bad').length,
    };
  });
  storeRows.sort((a, b) => b.redCount - a.redCount || a.store.number.localeCompare(b.store.number));
  const totals = combine(allSummary, allCosts);
  return { storeRows, totals, days };
}

// Days in the last `lookback` days (through yesterday) that are missing a report for any active store.
// Only daily and weekly reports count, since a day inside a longer report can't be shown on its own.
export function missingUploads(db, todayDate, lookback = 14) {
  const end = addDays(todayDate, -1);
  const start = addDays(end, -(lookback - 1));
  const stores = db.prepare('SELECT id FROM stores WHERE active = 1').all();
  const rows = db
    .prepare('SELECT store_id, report, start_date, end_date FROM report_rows WHERE end_date >= ? AND start_date <= ?')
    .all(start, end)
    .filter((r) => daysBetween(r.start_date, r.end_date) < 7);
  const out = [];
  for (const day of eachDay(start, end)) {
    const reports = ['summary', 'costs'].filter(
      (report) =>
        !stores.every((s) =>
          rows.some((r) => r.store_id === s.id && r.report === report && r.start_date <= day && r.end_date >= day),
        ),
    );
    if (reports.length) out.push({ day, reports });
  }
  return out;
}

// The bonus metrics a GM is ranked on, and which way is better.
export const RANKED = [
  { key: 'splh', better: (v) => -v },
  { key: 'food_var', better: (v) => Math.abs(v) },
  { key: 'extremes_pct', better: (v) => v },
  { key: 'otd', better: (v) => v },
];

// A store's place among the stores in the table on each bonus metric (1 is best).
// Stores with no number for a metric aren't counted for it.
export function ranksFor(table, storeId) {
  return RANKED.map(({ key, better }) => {
    const scored = table.storeRows
      .filter((r) => r.values[key] !== null && r.values[key] !== undefined)
      .map((r) => ({ id: r.store.id, score: better(r.values[key]) }))
      .sort((a, b) => a.score - b.score);
    const mine = scored.find((s) => s.id === storeId);
    const rank = mine ? scored.filter((s) => s.score < mine.score - 1e-12).length + 1 : null;
    return { key, label: METRIC[key].label, rank, of: scored.length };
  });
}
