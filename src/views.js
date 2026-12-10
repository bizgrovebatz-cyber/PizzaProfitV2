import { can, ROLES } from './permissions.js';
import { asset } from './assets.js';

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

// Icons for the sidebar and the phone tab bar: simple stroke drawings.
const ICONS = {
  home: '<path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z"/>',
  stores: '<path d="M4 9h16l-1-5H5zM5 9v11h14V9M9 20v-6h6v6"/>',
  forecast: '<path d="M4 19h16M6 16l4-5 3 3 5-7"/>',
  visits: '<path d="M9 4h6v3H9zM7 5H5v16h14V5h-2M8 13l3 3 5-6"/>',
  marketing: '<path d="M4 10v4h3l7 4V6l-7 4zM17 9a4 4 0 0 1 0 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
};
const icon = (name) => raw(`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);
const LOGO = raw('<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#F2B544" stroke-width="2" aria-hidden="true"><path d="M12 2 2 21h20z"/><circle cx="10" cy="14" r="1.5"/><circle cx="14" cy="17" r="1.5"/><circle cx="13" cy="11" r="1.2"/></svg>');

// Which main section a page belongs to, for the highlighted tab.
function sectionFor(url) {
  const path = url.split('?')[0];
  if (path === '/' || path.startsWith('/home') || path.startsWith('/metrics')) return 'home';
  if (path.startsWith('/stores')) return 'stores';
  if (path.startsWith('/forecast')) return 'forecast';
  if (path.startsWith('/visits')) return 'visits';
  if (path.startsWith('/social') || path.startsWith('/events')) return 'marketing';
  return 'settings';
}

export function navItems(user) {
  return [
    { key: 'home', href: '/home', label: 'Home' },
    { key: 'stores', href: '/stores', label: 'Stores' },
    { key: 'forecast', href: '/forecast', label: 'Forecast' },
    (can(user, 'audits.run') || can(user, 'audits.self')) && { key: 'visits', href: '/visits', label: 'Visits' },
    { key: 'marketing', href: '/social', label: 'Marketing' },
    { key: 'settings', href: '/settings', label: 'Settings' },
  ].filter(Boolean);
}

export function layout(req, { title, body, flash }) {
  const user = req.user;
  const on = sectionFor(req.originalUrl || '/');
  const items = user ? navItems(user) : [];
  const tabs = items.filter((i) => i.key !== 'marketing' && i.key !== 'settings').concat([{ key: 'settings', href: '/settings', label: 'More', icon: 'more' }]);
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#1B2A4A">
<title>${title} · Pizza Profit</title>
<link rel="stylesheet" href="${asset('/app.css')}">
</head>
<body class="${user ? 'shell' : 'bare'}">
${user
  ? html`<aside class="side" aria-label="Main">
      <a href="/home" class="brand">${LOGO}<span>Pizza Profit</span></a>
      <nav class="side-nav">
        ${items.map((i) => html`<a href="${i.href}" class="${i.key === on && 'on'}" ${i.key === on && raw('aria-current="page"')}>${icon(i.key)}<span>${i.label}</span></a>`)}
      </nav>
      <div class="side-foot">
        <a href="/account/password">${user.name}<span>${ROLES[user.role]}</span></a>
        <form method="post" action="/logout" class="inline">${csrfField(req)}<button class="link">Log out</button></form>
      </div>
    </aside>
    <header class="topbar"><a href="/home" class="brand">${LOGO}<span>Pizza Profit</span></a><span class="topbar-title">${title}</span></header>`
  : html`<header class="topbar bare-top"><span class="brand">${LOGO}<span>Pizza Profit</span></span></header>`}
<main class="content">
${flash && html`<p class="flash ${flash.type}">${flash.text}</p>`}
${body}
</main>
${user &&
html`<nav class="tabbar" aria-label="Tabs">
  ${tabs.map((i) => html`<a href="${i.href}" class="${i.key === on && 'on'}" ${i.key === on && raw('aria-current="page"')}>${icon(i.icon || i.key)}<span>${i.label}</span></a>`)}
</nav>`}
</body>
</html>`.s;
}
