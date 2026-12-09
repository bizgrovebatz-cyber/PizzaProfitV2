import writeExcelFile from 'write-excel-file/node';

// Builds made-up reports in the same layout Pulse exports ("All Stores (Grouped)").
// Real store data stays out of the repository.

const SUMMARY_HEADERS = [
  'Store', null, null, null, 'E', 'Royalty Sales (Tot)', 'Royalty Sales (Avg)', null, 'PCYA', 'Order Count',
  'Order Cnt PCYA', null, 'Actual Food %', 'Food Variance', 'Actual Labor %', 'Labor Variance', 'eADT',
  '% of Orders in Singles', '% of Est Extreme Deliveries', 'Avg Order Load Time', 'Avg Wait Time', 'Club Time',
  'Avg OTD Time', 'cDOT %', 'Carside OTD', 'Cash Over / Short', 'Last OA (US) OER (Intl)',
];

const COSTS_HEADERS = [
  'Store', null, null, null, 'E', 'Royalty Sales (Avg)', 'PCYA', null, 'Actual Food $ (Avg)', 'Actual Food %', null,
  'Food Variance', 'Actual Labor %', 'Labor Variance', 'Actual FL%', 'Sales per Labor Hr', 'Orders Per Labor Hour',
];

const usDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${m}/${d}/${y}`;
};

function titleRows(name, start, end, width) {
  const custom = start === end ? `Custom (${usDate(start)})` : `Custom (${usDate(start)} - ${usDate(end)})`;
  const pad = (row) => [...row, ...Array(Math.max(0, width - row.length)).fill(null)];
  return [
    pad([`PWR - Keys ${name} : All Stores (Grouped)`, null, null, custom]),
    pad([]),
    pad([null, null, null, `Keys ${name}`]),
    pad([]),
    pad([]),
  ];
}

// stores: [{ number, sales, pcya, orders, ... }]
export function summaryRows(start, end, stores) {
  const w = SUMMARY_HEADERS.length;
  const storeRow = (s) => [
    null, Number(s.number), null, null, 0, s.sales, s.sales, null, s.pcya ?? 0, s.orders ?? 100, s.orders_pcya ?? 0, null,
    s.food_pct ?? 0.3, s.food_var ?? 0, s.labor_pct ?? 0.25, s.labor_var ?? 0, s.eadt ?? 25, 0.4,
    s.extremes_pct ?? 0.05, 6, 4, 10, s.otd ?? 15, 0.6, null, s.cash_os ?? 0, 1,
  ];
  return [
    ...titleRows('Summary', start, end, w),
    SUMMARY_HEADERS,
    ['Group: Iowa ', ...Array(w - 1).fill(null)],
    ...stores.filter((s) => s.number < '6000').map(storeRow),
    ['5', '$1,000.00', ...Array(w - 2).fill(null)],
    ['Group: Lincoln ', ...Array(w - 1).fill(null)],
    ...stores.filter((s) => s.number >= '6000').map(storeRow),
    ["Proprietary & Confidential", ...Array(w - 1).fill(null)],
  ];
}

export function costsRows(start, end, stores) {
  const w = COSTS_HEADERS.length;
  return [
    ...titleRows('Costs', start, end, w),
    COSTS_HEADERS,
    ['Group: Iowa ', ...Array(w - 1).fill(null)],
    ...stores.map((s) => [
      null, Number(s.number), null, null, 0, s.sales_avg ?? s.sales, s.pcya ?? 0, null, 300, s.food_pct ?? 0.3, null,
      s.food_var ?? 0, s.labor_pct ?? 0.25, s.labor_var ?? 0, s.fl_pct ?? 0.55, s.splh, s.oplh ?? 2.5,
    ]),
  ];
}

export const toXlsx = (rows) => writeExcelFile(rows).toBuffer();
