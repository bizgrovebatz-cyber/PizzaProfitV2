import express from 'express';
import { METRICS, toDisplayUnits, fromDisplayUnits } from '../metrics.js';
import { transaction } from '../db.js';
import { cashLimit } from '../alerts.js';
import { setSetting } from '../visits.js';
import { html, layout, csrfField } from '../views.js';

const UNIT_HINT = { pct: '%', pts: '± pts', min: 'min', money: '$', money2: '$', num: '', count: '' };
const DIRECTION = { below: 'under', at_least: 'at least', within: 'within ±' };

export function goalsRoutes({ db }) {
  const r = express.Router();
  const goalMetrics = METRICS.filter((m) => m.goal);

  const page = (req, flash) => {
    const stores = db.prepare('SELECT * FROM stores WHERE active = 1 ORDER BY number').all();
    const rows = db.prepare('SELECT * FROM goals').all();
    const value = (storeId, metric) => {
      const g = rows.find((x) => x.store_id === storeId && x.metric === metric);
      return g ? toDisplayUnits(METRICS.find((m) => m.key === metric).unit, g.value) : '';
    };
    const input = (storeId, m) =>
      html`<td><input type="text" inputmode="decimal" name="g_${storeId}_${m.key}" value="${value(storeId, m.key)}"
        aria-label="${m.label} goal" class="goal-input"></td>`;
    return layout(req, {
      title: 'Goals',
      flash,
      body: html`<h1>Goals</h1>
      <p>These goals decide green and red in the metrics table. A goal in the <strong>Every store</strong> row applies to all stores,
        and a store’s own goal wins over it. Leave a box empty for no goal; that number shows grey.</p>
      <form method="post" action="/admin/goals">
        ${csrfField(req)}
        <div class="table-wrap"><table class="goals">
          <thead>
            <tr><th>Store</th>${goalMetrics.map((m) => html`<th>${m.label}<div class="note">${DIRECTION[m.goal]} ${UNIT_HINT[m.unit]}</div></th>`)}</tr>
          </thead>
          <tbody>
            <tr><th scope="row">Every store</th>${goalMetrics.map((m) => input(0, m))}</tr>
            ${stores.map((s) => html`<tr><th scope="row">${s.number} <span class="muted">${s.town}</span></th>${goalMetrics.map((m) => input(s.id, m))}</tr>`)}
          </tbody>
        </table></div>
        <button>Save goals</button>
      </form>
      <form method="post" action="/admin/goals/cash" class="card" style="margin-top:20px">
        ${csrfField(req)}
        <h2 style="margin-top:0">Cash over/short alert</h2>
        <label for="cash_limit">Flag a day that’s over or short by more than ($)</label>
        <input type="text" inputmode="decimal" id="cash_limit" name="cash_limit" value="${cashLimit(db)}">
        <button class="secondary">Save</button>
      </form>`,
    });
  };

  r.get('/', (req, res) => res.send(page(req, req.query.msg === 'saved' && { type: 'ok', text: 'Goals saved.' })));

  r.post('/', (req, res) => {
    const storeIds = [0, ...db.prepare('SELECT id FROM stores WHERE active = 1').all().map((s) => s.id)];
    const goals = [];
    for (const storeId of storeIds) {
      for (const m of goalMetrics) {
        const raw = String(req.body[`g_${storeId}_${m.key}`] ?? '').trim().replace(/[$,%±+]/g, '');
        if (raw === '') continue;
        const n = Number(raw);
        if (!Number.isFinite(n)) return res.status(400).send(page(req, { type: 'error', text: `“${raw}” isn’t a number (${m.label}).` }));
        goals.push([storeId, m.key, fromDisplayUnits(m.unit, m.goal === 'within' ? Math.abs(n) : n)]);
      }
    }
    transaction(db, () => {
      const marks = storeIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM goals WHERE store_id IN (${marks})`).run(...storeIds);
      const ins = db.prepare('INSERT INTO goals (store_id, metric, value) VALUES (?, ?, ?)');
      for (const g of goals) ins.run(...g);
    });
    res.redirect('/admin/goals?msg=saved');
  });

  r.post('/cash', (req, res) => {
    const n = Number(String(req.body.cash_limit ?? '').replace(/[$,\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0) return res.status(400).send(page(req, { type: 'error', text: 'Enter a dollar amount above 0 for the cash alert.' }));
    setSetting(db, 'cash_os_limit', String(n));
    res.redirect('/admin/goals?msg=saved');
  });

  return r;
}
