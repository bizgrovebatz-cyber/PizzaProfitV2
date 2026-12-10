import { addDays, today } from './calendar.js';
import { getSetting, setSetting } from './visits.js';

// Weather suggestions for the forecast, from the National Weather Service (api.weather.gov:
// free, no key, US public data). Each suggestion waits on the Events page for the owner, like an event.
// The percents are starting guesses the owner can change before approving.
export const RULES = [
  { test: (d) => d.snowIn >= 6 || d.iceIn >= 0.1, pct: -0.1, title: (d) => (d.iceIn >= 0.1 ? `Ice storm (${d.iceIn.toFixed(2)} in of ice)` : `Heavy snow (${d.snowIn.toFixed(1)} in)`), why: 'Unsafe roads slow deliveries and keep carryout customers home.' },
  { test: (d) => d.snowIn >= 1, pct: 0.08, title: (d) => `Snow (${d.snowIn.toFixed(1)} in)`, why: 'People stay in and order delivery.' },
  { test: (d) => d.highF !== null && d.highF <= 5, pct: 0.05, title: (d) => `Extreme cold (high ${Math.round(d.highF)}°F)`, why: 'People stay in and order delivery.' },
  { test: (d) => d.rainIn >= 0.5, pct: 0.05, title: (d) => `Heavy rain (${d.rainIn.toFixed(1)} in)`, why: 'People stay in and order delivery.' },
];

const MM_PER_IN = 25.4;
const UA = 'PizzaProfit store app (weather for sales forecast)';

// "2026-12-11T06:00:00+00:00/PT6H" -> the local date the period starts on.
function localDate(validTime, timeZone) {
  const start = new Date(validTime.split('/')[0]);
  return today(timeZone, start);
}

function byDay(series, timeZone, combine = (a, b) => a + b) {
  const out = new Map();
  for (const v of series?.values || []) {
    if (v.value === null || v.value === undefined) continue;
    const d = localDate(v.validTime, timeZone);
    out.set(d, out.has(d) ? combine(out.get(d), v.value) : v.value);
  }
  return out;
}

// Daily totals from the NWS grid forecast: snow, ice and rain in inches, high in °F.
export function dailyWeather(grid, timeZone) {
  const p = grid.properties || {};
  const snow = byDay(p.snowfallAmount, timeZone);
  const ice = byDay(p.iceAccumulation, timeZone);
  const precip = byDay(p.quantitativePrecipitation, timeZone);
  const high = byDay(p.maxTemperature, timeZone, Math.max);
  const days = [...new Set([...snow.keys(), ...ice.keys(), ...precip.keys(), ...high.keys()])].sort();
  return days.map((date) => {
    const snowIn = (snow.get(date) || 0) / MM_PER_IN;
    const iceIn = (ice.get(date) || 0) / MM_PER_IN;
    const precipIn = (precip.get(date) || 0) / MM_PER_IN;
    return {
      date,
      snowIn,
      iceIn,
      // Melted snow counts in precipitation; only count rain when it isn't snowing.
      rainIn: snowIn >= 0.5 ? 0 : precipIn,
      highF: high.has(date) ? high.get(date) * 9 / 5 + 32 : null,
    };
  });
}

export function suggestionFor(day) {
  const rule = RULES.find((r) => r.test(day));
  return rule ? { title: rule.title(day), pct: rule.pct, why: rule.why } : null;
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'application/geo+json' } });
  if (!res.ok) throw new Error(`weather service answered ${res.status}`);
  return res.json();
}

export async function storeWeather(fetchFn, store, timeZone) {
  if (store.lat === null || store.lat === undefined) throw new Error('no map point set on the Stores page');
  const point = await getJson(fetchFn, `https://api.weather.gov/points/${store.lat.toFixed(4)},${store.lon.toFixed(4)}`);
  const gridUrl = point.properties?.forecastGridData;
  if (!gridUrl || !gridUrl.startsWith('https://api.weather.gov/')) throw new Error('weather service gave no forecast for this point');
  return dailyWeather(await getJson(fetchFn, gridUrl), timeZone);
}

// One weather row per store and day. A pending one is updated as the forecast changes;
// one the owner already approved or dismissed is left alone.
export function saveWeather(db, store, days, todayDate) {
  let added = 0;
  const find = db.prepare("SELECT id, status FROM events WHERE store_id = ? AND found_by = 'weather' AND start_date = ?");
  for (const day of days) {
    if (day.date < todayDate || day.date > addDays(todayDate, 7)) continue;
    const s = suggestionFor(day);
    const existing = find.get(store.id, day.date);
    if (!s) {
      if (existing?.status === 'pending') db.prepare('DELETE FROM events WHERE id = ?').run(existing.id);
      continue;
    }
    if (existing) {
      if (existing.status === 'pending') {
        db.prepare('UPDATE events SET title = ?, details = ?, suggested_pct = ?, pct = ? WHERE id = ?').run(s.title, s.why, s.pct, s.pct, existing.id);
      }
      continue;
    }
    db.prepare(
      `INSERT INTO events (store_id, kind, title, details, source_url, start_date, end_date, suggested_pct, pct, status, found_by)
       VALUES (?, 'event', ?, ?, 'https://www.weather.gov/', ?, ?, ?, ?, 'pending', 'weather')`,
    ).run(store.id, s.title, s.why, day.date, day.date, s.pct, s.pct);
    added++;
  }
  return added;
}

let running = false;
export const weatherRunning = () => running;

export async function runWeather(db, { fetchFn = fetch, timeZone } = {}) {
  if (running) return null;
  running = true;
  const errors = [];
  let added = 0;
  try {
    const now = today(timeZone);
    for (const store of db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY number').all()) {
      try {
        added += saveWeather(db, store, await storeWeather(fetchFn, store, timeZone), now);
      } catch (err) {
        errors.push(`${store.number}: ${err.message}`);
      }
    }
    const result = { at: new Date().toISOString(), date: now, added, errors };
    setSetting(db, 'last_weather', JSON.stringify(result));
    return result;
  } finally {
    running = false;
  }
}

// Checks the weather once a day after 5 AM store time.
export function startDailyWeather(db, { timeZone, fetchFn = fetch, every = 15 * 60 * 1000 } = {}) {
  const tick = () => {
    const now = new Date();
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));
    const last = JSON.parse(getSetting(db, 'last_weather') || 'null');
    if (hour >= 5 && last?.date !== today(timeZone, now)) runWeather(db, { fetchFn, timeZone }).catch((err) => console.error('weather:', err.message));
  };
  const timer = setInterval(tick, every);
  timer.unref();
  setTimeout(tick, 5000).unref();
  return timer;
}
