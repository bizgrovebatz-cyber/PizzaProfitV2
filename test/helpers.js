import { openDb } from '../src/db.js';
import { createApp, ensureOwner } from '../src/app.js';
import { createLoginLimiter } from '../src/auth.js';

export const OWNER = { login: 'owner@example.com', name: 'Test Owner', password: 'owner-password-1' };

export async function startApp({ limiter, searchClient, writerClient, weatherFetch, mailer } = {}) {
  const db = openDb(':memory:');
  ensureOwner(db, OWNER);
  const app = createApp({ db, limiter: limiter ?? createLoginLimiter(), searchClient, writerClient, weatherFetch, mailer });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, base, close: () => new Promise((r) => server.close(r)) };
}

// A tiny browser: keeps the session cookie and reads the CSRF token from pages.
export class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
  }

  async request(method, path, form) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const item of [].concat(v)) params.append(k, item);
      body = params.toString();
    }
    const res = await fetch(this.base + path, { method, headers, body, redirect: 'manual' });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), text };
  }

  get(path) {
    return this.request('GET', path);
  }

  async csrf() {
    const page = await this.get('/account/password');
    return page.text.match(/name="_csrf" value="([^"]+)"/)?.[1];
  }

  // Posts a form as a logged-in user, adding the CSRF token.
  async post(path, form = {}) {
    return this.request('POST', path, { ...form, _csrf: await this.csrf() });
  }

  login(login, password) {
    return this.request('POST', '/login', { login, password });
  }
}

export const tempPasswordFrom = (html) => html.match(/Password: <span class="code">([^<]+)</)?.[1];
