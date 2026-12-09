// Dates are plain 'YYYY-MM-DD' strings. Math is done in UTC so daylight saving never shifts a day.

const DAY = 86400_000;

export const toDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => fmt(new Date(toDate(s).getTime() + n * DAY));
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY); // b - a
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmt(toDate(s)) === s;

export function eachDay(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

// Today's date where the stores are.
export function today(timeZone = process.env.APP_TIMEZONE || 'America/Chicago', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Business years start on a Monday. A year normally has 52 weeks (13 periods of 28 days);
// when the calendar needs a 53rd week, Period 13 runs 5 weeks. Known year starts are listed here;
// a year not listed starts 364 days after the one before it.
const YEAR_STARTS = {
  2026: '2025-12-29',
  2027: '2027-01-04',
};

export function yearStart(year) {
  if (YEAR_STARTS[year]) return YEAR_STARTS[year];
  const known = Object.keys(YEAR_STARTS).map(Number).sort((a, b) => a - b);
  const first = known[0];
  const last = known[known.length - 1];
  if (year > last) return addDays(YEAR_STARTS[last], 364 * (year - last));
  return addDays(YEAR_STARTS[first], -364 * (first - year));
}

export function periodRange(year, period) {
  const start = addDays(yearStart(year), (period - 1) * 28);
  const end = period === 13 ? addDays(yearStart(year + 1), -1) : addDays(start, 27);
  return { year, period, start, end };
}

export function periodFor(date) {
  let year = Number(date.slice(0, 4)) + 1;
  while (yearStart(year) > date) year--;
  const period = Math.min(13, Math.floor(daysBetween(yearStart(year), date) / 28) + 1);
  return periodRange(year, period);
}

// Monday to Sunday.
export function weekFor(date) {
  const dow = (toDate(date).getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(date, -dow);
  return { start, end: addDays(start, 6) };
}

export function rangeFor(view, date) {
  if (view === 'week') return weekFor(date);
  if (view === 'period') return periodFor(date);
  return { start: date, end: date };
}

export function shiftRange(view, date, steps) {
  if (view === 'day') return addDays(date, steps);
  if (view === 'week') return addDays(weekFor(date).start, 7 * steps);
  const p = periodFor(date);
  return steps > 0 ? addDays(p.end, 1) : addDays(p.start, -1);
}

export function prettyDate(s) {
  return toDate(s).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export function prettyRange(view, { start, end }) {
  if (view === 'day') return prettyDate(start);
  const short = (s) => toDate(s).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const label = view === 'period' ? `P${periodFor(start).period} ${periodFor(start).year} · ` : 'Week of ';
  return `${label}${short(start)} to ${short(end)}, ${end.slice(0, 4)}`;
}
