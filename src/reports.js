import { readSheet } from 'read-excel-file/node';
import { daysBetween, isDate } from './calendar.js';

// Reads the Pulse (PWR) "Keys Summary" and "Keys Costs" Excel exports.
// Works with the "All Stores (Grouped)" layout (title rows, then headers) and the
// shorter layout with extra store columns (DMA, State, City) and no title rows.

const SUMMARY_COLUMNS = {
  'Royalty Sales (Tot)': 'sales',
  PCYA: 'pcya',
  'Order Count': 'orders',
  'Order Cnt PCYA': 'orders_pcya',
  'Actual Food %': 'food_pct',
  'Food Variance': 'food_var',
  'Actual Labor %': 'labor_pct',
  'Labor Variance': 'labor_var',
  eADT: 'eadt',
  '% of Orders in Singles': 'singles_pct',
  '% of Est Extreme Deliveries': 'extremes_pct',
  'Avg Order Load Time': 'load_time',
  'Avg Wait Time': 'wait_time',
  'Club Time': 'club_time',
  'Avg OTD Time': 'otd',
  'cDOT %': 'cdot_pct',
  'Carside OTD': 'carside_otd',
  'Cash Over / Short': 'cash_os',
  'Last OA (US) OER (Intl)': 'last_oa',
  'Last Self OA (US) Self OER (Intl)': 'last_self_oa',
};

const COSTS_COLUMNS = {
  'Royalty Sales (Avg)': 'sales_avg',
  PCYA: 'pcya',
  'Actual Food $ (Avg)': 'food_dollars_avg',
  'Actual Food %': 'food_pct',
  'Food Variance': 'food_var',
  'Actual Labor %': 'labor_pct',
  'Labor Variance': 'labor_var',
  'Actual FL%': 'fl_pct',
  'Sales per Labor Hr': 'splh',
  'Orders Per Labor Hour': 'oplh',
};

const usDate = (s) => {
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};

export function datesFromText(text) {
  const custom = String(text).match(/\((\d{1,2}\/\d{1,2}\/\d{4})(?:\s*-\s*(\d{1,2}\/\d{1,2}\/\d{4}))?\)/);
  if (custom) {
    const start = usDate(custom[1]);
    return { start, end: custom[2] ? usDate(custom[2]) : start };
  }
  const iso = String(text).match(/(\d{4}-\d{2}-\d{2})(?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/);
  if (iso) return { start: iso[1], end: iso[2] || iso[1] };
  return null;
}

// Royalty Sales (Avg) and Order Count are averages per week, counting any range under a week as one week.
export const weeksIn = (start, end) => Math.max(1, Math.round((daysBetween(start, end) + 1) / 7));

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseKeysRows(rows, filename = '') {
  const top = rows.slice(0, 6).flat().filter((c) => typeof c === 'string');
  const titleText = top.join(' ') + ' ' + filename;
  const report = /keys\s+summary/i.test(titleText) ? 'summary' : /keys\s+costs/i.test(titleText) ? 'costs' : null;
  if (!report) return { error: 'This doesn’t look like a Keys Summary or Keys Costs report.' };

  const dates = top.map(datesFromText).find(Boolean) || datesFromText(filename);
  if (!dates || !isDate(dates.start) || !isDate(dates.end) || dates.end < dates.start) {
    return { error: 'Couldn’t find the report’s dates. Keep the dates in the file name, like “(2026-12-05)”.' };
  }

  const headerIndex = rows.findIndex((r) => r.some((c) => typeof c === 'string' && c.trim() === 'Store'));
  if (headerIndex < 0) return { error: 'Couldn’t find the “Store” column.' };
  const header = rows[headerIndex].map((c) => (typeof c === 'string' ? c.trim() : c));
  const columns = report === 'summary' ? SUMMARY_COLUMNS : COSTS_COLUMNS;
  const index = {};
  header.forEach((label, i) => {
    if (columns[label] && index[columns[label]] === undefined) index[columns[label]] = i;
  });
  const needed = report === 'summary' ? ['sales', 'orders'] : ['sales_avg', 'splh'];
  const missing = needed.filter((k) => index[k] === undefined);
  if (missing.length) return { error: `The report is missing columns it needs: ${missing.join(', ')}.` };

  const stores = [];
  for (const row of rows.slice(headerIndex + 1)) {
    // Store rows have the store number as a whole number in one of the first cells.
    // Group and total rows have text there instead.
    const number = row.slice(0, 3).find((c) => Number.isInteger(c) && c >= 100);
    if (number === undefined) continue;
    const data = {};
    for (const [key, i] of Object.entries(index)) data[key] = num(row[i]);
    // Order Count and the Costs report's sales are averages per week; turn them into totals.
    const weeks = weeksIn(dates.start, dates.end);
    if (report === 'costs' && data.sales_avg !== null) data.sales = data.sales_avg * weeks;
    if (report === 'summary' && data.orders !== null) data.orders = data.orders * weeks;
    if (data.sales === null) continue;
    stores.push({ number: String(number), data });
  }
  if (!stores.length) return { error: 'No store rows were found in this report.' };
  return { report, start: dates.start, end: dates.end, stores };
}

export async function parseKeysFile(buffer, filename) {
  let rows;
  try {
    rows = await readSheet(buffer);
  } catch {
    return { error: 'This file couldn’t be opened. Upload the .xlsx file exactly as Pulse exports it.' };
  }
  return parseKeysRows(rows, filename);
}
