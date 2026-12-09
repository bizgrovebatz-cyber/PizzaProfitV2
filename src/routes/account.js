import express from 'express';
import {
  checkLogin,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  destroySessions,
  hashPassword,
  verifyPassword,
  passwordProblem,
  MIN_PASSWORD_LENGTH,
} from '../auth.js';
import { html, layout, csrfField } from '../views.js';

export function accountRoutes({ db, limiter, secureCookies }) {
  const r = express.Router();

  const loginPage = (req, { login = '', error } = {}) =>
    layout(req, {
      title: 'Log in',
      flash: error && { type: 'error', text: error },
      body: html`<div class="card narrow">
        <h1>Log in</h1>
        <form method="post" action="/login">
          <label for="login">Email or username</label>
          <input type="text" id="login" name="login" value="${login}" autocomplete="username" autofocus required>
          <label for="password">Password</label>
          <input type="password" id="password" name="password" autocomplete="current-password" required>
          <button>Log in</button>
        </form>
      </div>`,
    });

  r.get('/login', (req, res) => {
    if (req.user) return res.redirect('/');
    res.send(loginPage(req));
  });

  r.post('/login', (req, res) => {
    const login = String(req.body.login || '').trim();
    const password = String(req.body.password || '');
    if (limiter.blocked(req.ip, login)) {
      return res.status(429).send(loginPage(req, { login, error: 'Too many tries. Wait 15 minutes and try again.' }));
    }
    const user = checkLogin(db, login, password);
    if (!user) {
      limiter.fail(req.ip, login);
      return res.status(401).send(loginPage(req, { login, error: 'That email or password is not right.' }));
    }
    limiter.reset(req.ip, login);
    const { token, expires } = createSession(db, user.id);
    setSessionCookie(res, token, expires, secureCookies);
    res.redirect(user.must_change_password ? '/account/password' : '/');
  });

  r.post('/logout', (req, res) => {
    if (req.user) destroySessions(db, req.user.id);
    clearSessionCookie(res);
    res.redirect('/login');
  });

  const passwordPage = (req, flash) =>
    layout(req, {
      title: 'Change password',
      flash,
      body: html`<div class="card narrow">
        <h1>Change password</h1>
        ${req.user.must_change_password && html`<p>Pick your own password before you go on.</p>`}
        <form method="post" action="/account/password">
          ${csrfField(req)}
          <label for="current">Current password</label>
          <input type="password" id="current" name="current" autocomplete="current-password" required>
          <label for="next">New password (at least ${MIN_PASSWORD_LENGTH} characters)</label>
          <input type="password" id="next" name="next" autocomplete="new-password" required>
          <label for="confirm">New password again</label>
          <input type="password" id="confirm" name="confirm" autocomplete="new-password" required>
          <button>Save password</button>
        </form>
      </div>`,
    });

  r.use('/account', (req, res, next) => (req.user ? next() : res.redirect('/login')));

  r.get('/account/password', (req, res) => res.send(passwordPage(req)));

  r.post('/account/password', (req, res) => {
    const { current, next, confirm } = req.body;
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    let error = null;
    if (!verifyPassword(String(current || ''), row.password_hash)) error = 'Your current password is not right.';
    else if (next !== confirm) error = 'The two new passwords don’t match.';
    else if (next === current) error = 'Pick a password different from the current one.';
    else error = passwordProblem(next);
    if (error) return res.status(400).send(passwordPage(req, { type: 'error', text: error }));

    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
      hashPassword(next),
      req.user.id,
    );
    // Log out every other device that was using the old password.
    destroySessions(db, req.user.id, req.sessionToken);
    res.redirect('/metrics?msg=password');
  });

  return r;
}
