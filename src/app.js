import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionMiddleware, csrfMiddleware, createLoginLimiter, hashPassword, passwordProblem } from './auth.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes, requireCapability } from './routes/admin.js';
import { metricsRoutes } from './routes/metrics.js';
import { uploadRoutes } from './routes/upload.js';
import { goalsRoutes } from './routes/goals.js';
import { forecastRoutes } from './routes/forecast.js';
import { eventsRoutes } from './routes/events.js';
import { socialRoutes } from './routes/social.js';
import { visitsRoutes } from './routes/visits.js';
import { certsRoutes } from './routes/certs.js';
import { notesRoutes } from './routes/notes.js';
import { digestRoutes } from './routes/digest.js';
import { homeRoutes } from './routes/home.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Creates the first Owner login from environment settings when there is no Owner yet.
export function ensureOwner(db, { login, name, password } = {}) {
  const hasOwner = db.prepare("SELECT 1 FROM users WHERE role = 'owner'").get();
  if (hasOwner) return false;
  if (!login || !password) {
    throw new Error('No Owner login exists yet. Set OWNER_LOGIN and OWNER_PASSWORD to create one.');
  }
  const problem = passwordProblem(password);
  if (problem) throw new Error(`OWNER_PASSWORD: ${problem}`);
  db.prepare("INSERT INTO users (login, name, role, password_hash) VALUES (?, ?, 'owner', ?)").run(
    login.trim(),
    (name || 'Owner').trim(),
    hashPassword(password),
  );
  return true;
}

export function createApp({ db, secureCookies = false, limiter = createLoginLimiter(), timeZone, searchClient, writerClient, weatherFetch, mailer }) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'",
    });
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  // Pages link files with a content hash (src/assets.js), so those URLs can be cached for good.
  // Anything requested without the hash is checked again on every load.
  app.use(express.static(publicDir, {
    setHeaders(res) {
      res.setHeader('Cache-Control', res.req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(sessionMiddleware(db));
  app.use(csrfMiddleware);

  app.use(accountRoutes({ db, limiter, secureCookies }));

  // Everything below needs a login, and a new password if the owner set a temporary one.
  app.use((req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (req.user.must_change_password) return res.redirect('/account/password');
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/', (req, res) => res.redirect('/home'));
  app.use(homeRoutes({ db, timeZone }));
  app.use('/metrics', metricsRoutes({ db, timeZone }));
  app.use('/forecast', forecastRoutes({ db, timeZone }));
  app.use('/events', eventsRoutes({ db, timeZone, searchClient, weatherFetch }));
  app.use('/social', socialRoutes({ db, timeZone, writerClient }));
  app.use('/visits', visitsRoutes({ db, timeZone }));
  app.use('/certs', certsRoutes({ db, timeZone }));
  app.use('/notes', requireCapability('notes.gm'), notesRoutes({ db, timeZone }));
  app.use('/digest', requireCapability('users.manage'), digestRoutes({ db, timeZone, mailer }));
  app.use('/upload', requireCapability('data.upload'), uploadRoutes({ db }));
  app.use('/admin/goals', requireCapability('goals.manage'), goalsRoutes({ db }));
  app.use('/admin', requireCapability('users.manage'), adminRoutes({ db }));

  app.use((req, res) => res.status(404).send('Page not found.'));
  return app;
}
