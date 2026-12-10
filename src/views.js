import { can, ROLES } from './permissions.js';

// Tagged template that escapes every interpolated value unless it is wrapped in raw().
class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
export const raw = (s) => new Raw(String(s));

const escape = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function render(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === false || v === null || v === undefined) return '';
  return escape(v);
}

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    out += render(v) + strings[i + 1];
  });
  return new Raw(out);
}

export const csrfField = (req) => html`<input type="hidden" name="_csrf" value="${req.session?.csrf}">`;

export function layout(req, { title, body, flash }) {
  const user = req.user;
  const nav = user
    ? html`<nav>
        <a href="/metrics">Metrics</a>
        <a href="/forecast">Forecast</a>
        <a href="/events">Events</a>
        <a href="/social">Coupons</a>
        ${(can(user, 'audits.run') || can(user, 'audits.self')) && html`<a href="/visits">Visits</a>`}
        <a href="/certs">Certificates</a>
        ${can(user, 'notes.gm') && html`<a href="/notes">GM notes</a>`}
        ${can(user, 'data.upload') && html`<a href="/upload">Upload</a>`}
        ${can(user, 'goals.manage') && html`<a href="/admin/goals">Goals</a>`}
        ${can(user, 'users.manage') && html`<a href="/admin/users">Logins</a>`}
        ${can(user, 'users.manage') && html`<a href="/digest">Email</a>`}
        ${can(user, 'stores.manage') && html`<a href="/admin/stores">Stores</a>`}
        <span class="spacer"></span>
        <a href="/account/password" class="muted">${user.name} · ${ROLES[user.role]}</a>
        <form method="post" action="/logout" class="inline">
          ${csrfField(req)}<button class="link">Log out</button>
        </form>
      </nav>`
    : '';
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Pizza Profit</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header><div class="wrap"><a href="/" class="brand">Pizza Profit</a>${nav}</div></header>
<main class="wrap">
${flash && html`<p class="flash ${flash.type}">${flash.text}</p>`}
${body}
</main>
</body>
</html>`.s;
}
