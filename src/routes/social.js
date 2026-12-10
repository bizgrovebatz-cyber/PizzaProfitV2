import express from 'express';
import { storesFor, canSeeStore } from '../permissions.js';
import { today, prettyRange } from '../calendar.js';
import { weekOutlook, templatePosts, writePosts, writerAvailable, defaultClient, COST_LIMIT } from '../coupons.js';
import { formatValue } from '../metrics.js';
import { html, layout, csrfField } from '../views.js';
import { asset } from '../assets.js';

const money = (v) => formatValue('money', v);
const pct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
const signed = (v) => (v === null || v === undefined ? '' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`);

// Posts with a Copy button. The text box also lets people select and copy by hand.
const postList = (posts) => html`<div class="posts">
  ${posts.map(
    (p) => html`<div class="post">
      <div class="post-head"><strong>${p.channel}</strong> <button type="button" class="secondary small" data-copy>Copy</button></div>
      <textarea readonly rows="4">${p.text}</textarea>
    </div>`,
  )}
</div>`;

const marketingNav = (on) => html`<nav class="subnav" aria-label="Marketing"><a href="/social" class="${on === 'social' && 'on'}">Coupon posts</a><a href="/events" class="${on === 'events' && 'on'}">Events and weather</a></nav>`;

export function socialRoutes({ db, timeZone, writerClient }) {
  const r = express.Router();
  const canWrite = () => Boolean(writerClient) || writerAvailable();

  const storeCard = (req, o, written) => {
    const status =
      o.vsAverage === null
        ? html`<span class="muted">Not enough uploads to compare yet (needs a full week of daily uploads in the last 4 weeks).</span>`
        : o.below
          ? html`<span class="down"><strong>Forecast ${signed(o.vsAverage)} below an average week</strong> (about ${money(o.gap)} short).</span>`
          : html`<span class="up">Forecast ${signed(o.vsAverage)} vs an average week. No coupon needed.</span>`;

    const costs = html`<p class="note">Food ${pct(o.foodPct)} + Labor ${pct(o.laborPct)} over the last 4 weeks.
      ${o.maxDiscount === null
        ? 'Upload Food % and Labor % to work out deals.'
        : html`Largest discount that keeps food + labor at or under ${COST_LIMIT * 100}% of the discounted price: <strong>${pct(o.maxDiscount)}</strong>.`}</p>`;

    const deals = o.deals.length
      ? o.deals.map(
          (deal, i) => html`<div class="deal">
            <h4>${deal.text}</h4>
            ${written && written.deal === i
              ? html`<p class="note">Written by Claude. Check it before you post.</p>${postList(written.posts)}`
              : postList(templatePosts(o, deal))}
            ${canWrite() &&
            html`<form method="post" action="/social/write" class="inline">
              ${csrfField(req)}<input type="hidden" name="store" value="${o.store.id}"><input type="hidden" name="deal" value="${i}">
              <button class="secondary small">${written && written.deal === i ? 'Write again with Claude' : 'Write with Claude'}</button>
            </form>`}
          </div>`,
        )
      : o.maxDiscount !== null && html`<p class="muted">Costs are too high this month for a deal that keeps the margin.</p>`;

    return html`<section class="card ${o.below && 'below'}" id="store-${o.store.id}">
      <h3 style="margin-top:0">${o.store.number} ${o.store.town}</h3>
      <p>This week: forecast ${money(o.forecast)}, average week ${money(o.average)}${o.averageWeeks && o.averageWeeks < 4 ? ` (from ${o.averageWeeks} full week${o.averageWeeks === 1 ? '' : 's'})` : ''}.<br>${status}</p>
      ${o.events.length > 0 && html`<p class="note">Approved events this week: ${o.events.map((e) => e.title).join('; ')}</p>`}
      ${costs}
      ${o.below ? deals : o.deals.length > 0 && html`<details><summary>Show deals and posts anyway</summary>${deals}</details>`}
    </section>`;
  };

  const page = (req, res, { flash, written } = {}) => {
    const now = today(timeZone);
    const stores = storesFor(db, req.user);
    const outlook = weekOutlook(db, stores, now);
    outlook.sort((a, b) => (b.below - a.below) || (a.vsAverage ?? 0) - (b.vsAverage ?? 0));
    const week = outlook[0]?.week;
    const body = html`${marketingNav('social')}<h1>Coupon posts</h1>
      <p>When a store’s forecast for this week${week ? ` (${prettyRange('week', week).replace('Week of ', '')})` : ''} is below its average week,
        here are deals that keep a 30% margin and posts to go with them. Nothing is posted for you: copy a post and put it up yourself.</p>
      ${!canWrite() && html`<p class="note">These posts come from templates. Add an ANTHROPIC_API_KEY setting where the app is hosted to have Claude write fresh ones.</p>`}
      ${outlook.length ? outlook.map((o) => storeCard(req, o, written && written.store === o.store.id ? written : null)) : html`<p class="muted">You have no stores yet.</p>`}
      <script src="${asset('/copy.js')}"></script>`;
    res.send(layout(req, { title: 'Coupon posts', body, flash }));
  };

  r.get('/', (req, res) => page(req, res));

  r.post('/write', async (req, res) => {
    const storeId = Number(req.body.store);
    const dealIndex = Number(req.body.deal);
    if (!canSeeStore(db, req.user, storeId)) return res.status(403).send('Not allowed.');
    if (!canWrite()) return page(req, res, { flash: { type: 'warn', text: 'Claude isn’t set up yet.' } });
    const store = storesFor(db, req.user).find((s) => s.id === storeId);
    const o = store && weekOutlook(db, [store], today(timeZone))[0];
    const deal = o?.deals[dealIndex];
    if (!deal) return page(req, res, { flash: { type: 'warn', text: 'That deal no longer fits. The page has been refreshed.' } });
    try {
      const posts = await writePosts(writerClient || defaultClient(), o, deal);
      page(req, res, { written: { store: storeId, deal: dealIndex, posts } });
    } catch (err) {
      console.error('writePosts failed:', err.message);
      page(req, res, { flash: { type: 'warn', text: `Claude couldn’t write the posts: ${err.message}` } });
    }
  });

  return r;
}
