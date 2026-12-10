import Anthropic from '@anthropic-ai/sdk';
import { addDays, weekFor, eachDay } from './calendar.js';
import { buildTable } from './metrics.js';
import { buildForecast } from './forecast.js';

// Coupon deals for weeks a store is forecast below its average week.
//
// The 30% margin rule: after the discount, food plus labor cost must stay at or under 70% of the
// discounted price, using the store's Food % and Labor % from the last 4 weeks of uploads.
// With food + labor = FL of the regular price, a discount d keeps the rule when FL <= 0.70 x (1 - d),
// so the largest discount is d = 1 - FL / 0.70.

export const COST_LIMIT = 0.7;

export function maxDiscount(foodPct, laborPct, limit = COST_LIMIT) {
  if (foodPct === null || laborPct === null || foodPct === undefined || laborPct === undefined) return null;
  return Math.max(0, 1 - (foodPct + laborPct) / limit);
}

// Deals that fit inside the largest discount: a percent off, and dollars off a minimum order.
export function dealsFor(max, avgTicket) {
  if (max === null || max < 0.05) return [];
  const pct = Math.min(30, Math.floor((max * 100) / 5) * 5);
  const deals = [{ kind: 'percent', text: `${pct}% off any online order`, discount: pct / 100 }];
  if (avgTicket) {
    const minOrder = Math.ceil(avgTicket / 5) * 5;
    const off = Math.floor(max * minOrder);
    if (off >= 2) deals.push({ kind: 'dollars', text: `$${off} off online orders of $${minOrder} or more`, discount: off / minOrder });
  }
  return deals;
}

// Average sales of the last 4 full weeks (Monday to Sunday) with all 7 days uploaded.
function averageWeek(db, storeId, weekStart) {
  const start = addDays(weekStart, -28);
  const rows = db
    .prepare(
      `SELECT start_date, data FROM report_rows WHERE store_id = ? AND report = 'summary'
       AND start_date = end_date AND start_date >= ? AND start_date < ?`,
    )
    .all(storeId, start, weekStart);
  const byDay = new Map(rows.map((r) => [r.start_date, JSON.parse(r.data).sales]));
  const weeks = [];
  for (let w = start; w < weekStart; w = addDays(w, 7)) {
    const days = eachDay(w, addDays(w, 6));
    if (days.every((d) => typeof byDay.get(d) === 'number')) weeks.push(days.reduce((a, d) => a + byDay.get(d), 0));
  }
  return weeks.length ? { value: weeks.reduce((a, b) => a + b, 0) / weeks.length, weeks: weeks.length } : null;
}

// For each store: this week's forecast against its average week, its costs, and the deals that fit.
export function weekOutlook(db, stores, todayDate) {
  const week = weekFor(todayDate);
  const { rows } = buildForecast(db, stores, week, todayDate);
  const recent = buildTable(db, stores, { start: addDays(todayDate, -28), end: addDays(todayDate, -1) });
  return stores.map((store) => {
    const f = rows.find((r) => r.store.id === store.id);
    const avg = averageWeek(db, store.id, week.start);
    const costs = recent.storeRows.find((r) => r.store.id === store.id)?.values || {};
    const avgTicket = costs.sales && costs.orders ? costs.sales / costs.orders : null;
    const max = maxDiscount(costs.food_pct ?? null, costs.labor_pct ?? null);
    const vsAverage = f?.forecast && avg ? f.forecast / avg.value - 1 : null;
    return {
      store,
      week,
      forecast: f?.forecast ?? null,
      average: avg?.value ?? null,
      averageWeeks: avg?.weeks ?? 0,
      vsAverage,
      below: vsAverage !== null && vsAverage < 0,
      gap: vsAverage !== null && vsAverage < 0 ? avg.value - f.forecast : 0,
      foodPct: costs.food_pct ?? null,
      laborPct: costs.labor_pct ?? null,
      avgTicket,
      maxDiscount: max,
      deals: dealsFor(max, avgTicket),
      events: (f?.days || []).flatMap((d) => d.events).filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i),
    };
  });
}

// Ready-to-copy posts built from a template, used when Claude isn't set up.
export function templatePosts(o, deal) {
  const town = o.store.town;
  return [
    { channel: 'Facebook', text: `Pizza night in ${town}? This week only at Domino's ${town}: ${deal.text}. Order online or in the app and pick it up hot, or we'll bring it to you.` },
    { channel: 'Instagram', text: `${town}, this one's for you 🍕 ${deal.text} this week at Domino's ${town}. Order online. #${town.replace(/\W/g, '')} #pizzanight` },
    { channel: 'Text or email', text: `Domino's ${town}: ${deal.text} through Sunday. Order online.` },
  ];
}

const POSTS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['posts'],
  properties: {
    posts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['channel', 'text'],
        properties: { channel: { type: 'string', enum: ['Facebook', 'Instagram', 'Text or email'] }, text: { type: 'string' } },
      },
    },
  },
};

// Has Claude write the posts. The deal text is fixed: Claude may not change the offer.
export async function writePosts(client, o, deal) {
  const events = o.events.length ? `Things happening in town this week: ${o.events.map((e) => e.title).join('; ')}.` : '';
  const res = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: POSTS_SCHEMA } },
    messages: [
      {
        role: 'user',
        content: `Write three short social posts for the Domino's store in ${o.store.town}, Iowa, to bring in orders this week.
The offer is exactly: "${deal.text}", good through Sunday. Use that wording for the offer and don't add any other discount, price or promise.
${events} Mention a local event only if it fits naturally.
Write one for Facebook (2 to 3 sentences), one for Instagram (short, up to 3 hashtags) and one for a text or email blast (one sentence).
Friendly and local, no all caps, at most one emoji per post.`,
      },
    ],
  });
  if (res.stop_reason === 'refusal') throw new Error('Claude declined to write the posts.');
  const text = res.content.find((b) => b.type === 'text')?.text;
  const parsed = JSON.parse(text || '{}');
  const posts = (parsed.posts || []).filter((p) => p && typeof p.text === 'string' && p.text.trim());
  if (!posts.length) throw new Error('No posts came back.');
  return posts.map((p) => ({ channel: p.channel, text: p.text.trim().slice(0, 1000) }));
}

export const writerAvailable = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const defaultClient = () => new Anthropic();
