import crypto from 'node:crypto';

const SESSION_COOKIE = 'pp_session';
const SESSION_DAYS = 14;
const SCRYPT_N = 16384;
export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: SCRYPT_N });
  return `scrypt$${SCRYPT_N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [scheme, n, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(n) });
  return crypto.timingSafeEqual(expected, actual);
}

// Used when a login doesn't exist, so a wrong login takes as long as a wrong password.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export function checkLogin(db, login, password) {
  const user = db.prepare('SELECT * FROM users WHERE login = ?').get(String(login).trim());
  const ok = verifyPassword(String(password), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok || !user.active) return null;
  return user;
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

export function randomPassword() {
  // Easy to read aloud or text to someone: no 0/O or 1/l.
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 86400_000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)').run(
    sha256(token),
    userId,
    csrf,
    expires,
  );
  return { token, expires };
}

export function destroySessions(db, userId, exceptToken) {
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(exceptToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setSessionCookie(res, token, expires, secure) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    expires: new Date(expires),
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

// Attaches req.user, req.session and req.sessionToken when the cookie is valid.
export function sessionMiddleware(db) {
  return (req, res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const row = db
        .prepare(
          `SELECT s.csrf, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ?`,
        )
        .get(sha256(token));
      if (row && row.expires_at > Date.now() && row.active) {
        const { csrf, expires_at, password_hash, ...user } = row;
        req.user = user;
        req.session = { csrf };
        req.sessionToken = token;
      } else if (row) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
      }
    }
    next();
  };
}

// Blocks form posts from other sites. Logged-in posts must also carry the session's CSRF token.
export function csrfMiddleware(req, res, next) {
  if (req.method !== 'POST') return next();
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (originHost !== host) return res.status(403).send('Cross-site request blocked.');
  }
  // File uploads send the token in the address, since their form body is read later.
  const token = req.body?._csrf ?? req.query._csrf;
  if (req.session && token !== req.session.csrf) {
    return res.status(403).send('This form expired. Go back, refresh the page and try again.');
  }
  next();
}

// Simple in-memory limit on failed logins: 10 per login+IP per 15 minutes.
export function createLoginLimiter({ max = 10, windowMs = 15 * 60_000 } = {}) {
  const fails = new Map();
  const key = (ip, login) => `${ip}|${String(login).toLowerCase()}`;
  return {
    blocked(ip, login) {
      const f = fails.get(key(ip, login));
      if (!f) return false;
      if (Date.now() - f.first > windowMs) {
        fails.delete(key(ip, login));
        return false;
      }
      return f.count >= max;
    },
    fail(ip, login) {
      const k = key(ip, login);
      const f = fails.get(k);
      if (!f || Date.now() - f.first > windowMs) fails.set(k, { first: Date.now(), count: 1 });
      else f.count++;
    },
    reset(ip, login) {
      fails.delete(key(ip, login));
    },
  };
}
