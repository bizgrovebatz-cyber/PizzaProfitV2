import express from 'express';
import { today } from '../calendar.js';
import { buildDigest, recipients, sendDigests } from '../digest.js';
import { getSetting } from '../visits.js';
import { html, layout, csrfField } from '../views.js';

// The owner's page for the morning email: who gets it, a preview, and a test send.
export function digestRoutes({ db, timeZone, mailer }) {
  const r = express.Router();

  r.get('/', (req, res) => {
    const list = recipients(db);
    const who = list.find((x) => x.user.id === Number(req.query.user)) || list.find((x) => x.user.id === req.user.id) || null;
    const preview = buildDigest(db, who?.user || req.user, today(timeZone));
    const last = JSON.parse(getSetting(db, 'last_digest') || 'null');
    const flash = req.query.msg === 'sent' ? { type: 'ok', text: 'Test email sent.' } : req.query.msg === 'failed' ? { type: 'error', text: `The test email failed: ${req.query.why || ''}` } : null;
    const body = html`<h1>Morning email</h1>
      ${!mailer && html`<p class="flash warn">Email is off. Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM settings where the app is hosted to turn it on.</p>`}
      <p>Every day at 7 AM, owners and DMs get their stores and each GM gets their own store.
        People whose login isn’t an email address get it at the store email instead (GMs) or not at all.</p>
      ${last && html`<p class="note">Last sent ${last.date}: ${last.sent} email${last.sent === 1 ? '' : 's'}.${last.errors?.length ? ` Problems: ${last.errors.join('; ')}` : ''}</p>`}
      <table><thead><tr><th>Who</th><th>Sent to</th><th>Stores</th><th></th></tr></thead><tbody>
        ${list.map((x) => html`<tr><td>${x.user.name}</td><td>${x.to}</td><td>${x.stores.map((s) => s.number).join(', ')}</td><td><a href="/digest?user=${x.user.id}">Preview</a></td></tr>`)}
      </tbody></table>
      ${mailer && who && html`<form method="post" action="/digest/test" class="inline">${csrfField(req)}<button class="secondary small">Send my email now as a test</button></form>`}
      <h2>Preview${who ? `: ${who.user.name}` : ''}</h2>
      <div class="card"><p><strong>${preview.subject}</strong></p><pre style="white-space:pre-wrap;font:inherit">${preview.text}</pre></div>`;
    res.send(layout(req, { title: 'Morning email', body, flash }));
  });

  r.post('/test', async (req, res) => {
    if (!mailer) return res.redirect('/digest');
    const out = await sendDigests(db, { mailer, timeZone, only: req.user.id });
    if (!out || out.errors.length || !out.sent.length) {
      return res.redirect(`/digest?msg=failed&why=${encodeURIComponent(out?.errors[0] || 'your login isn’t an email address')}`);
    }
    res.redirect('/digest?msg=sent');
  });

  return r;
}
