/*
 * DM Store Audit — cloud server
 * Zero-dependency Node.js server: serves the app, stores audits as JSON files,
 * and protects everything with HTTP Basic Auth over HTTPS (TLS handled by host).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '8080', 10);
const APP_DIR = path.resolve(process.env.APP_DIR || path.join(__dirname, 'public'));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const REC_DIR = path.join(DATA_DIR, 'records');
const PUBLIC_URL = process.env.PUBLIC_URL || '';
const USER = process.env.APP_USER || '';
const PASS = process.env.APP_PASSWORD || '';

fs.mkdirSync(REC_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm':  'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2':'font/woff2',
};

function send(res, status, body, type) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body == null ? '' : body);
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}
function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8');
}

function authOk(req) {
  if (!PASS) return true; // no password configured -> open (set APP_PASSWORD in production!)
  const h = req.headers['authorization'] || '';
  if (h.indexOf('Basic ') !== 0) return false;
  let cred = '';
  try { cred = Buffer.from(h.slice(6), 'base64').toString('utf8'); } catch (e) { return false; }
  const i = cred.indexOf(':');
  if (i < 0) return false;
  const u = cred.slice(0, i);
  const p = cred.slice(i + 1);
  return u === USER && p === PASS;
}

function readBody(req, cb) {
  const chunks = [];
  let size = 0;
  const LIMIT = 30 * 1024 * 1024; // 30 MB (photos)
  let done = false;
  req.on('data', (c) => {
    size += c.length;
    if (size > LIMIT) { done = true; req.destroy(); cb(''); return; }
    chunks.push(c);
  });
  req.on('end', () => { if (!done) cb(Buffer.concat(chunks).toString('utf8')); });
  req.on('error', () => { if (!done) cb(''); });
}

const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9\-]/g, '');
const recFile = (id) => path.join(REC_DIR, safeId(id) + '.json');

function listRecords(cb) {
  fs.readdir(REC_DIR, (err, files) => {
    if (err) return cb([]);
    const out = [];
    files.filter(f => f.endsWith('.json')).forEach(f => {
      try { out.push(JSON.parse(fs.readFileSync(path.join(REC_DIR, f), 'utf8'))); } catch (e) {}
    });
    cb(out);
  });
}

function meta(o) {
  return {
    id: o.id, store: o.store, date: o.date, rating: o.rating,
    passed: o.passed, failed: o.failed, critical: o.critical, updatedAt: o.updatedAt,
  };
}
function clean(rec, id, createdAt) {
  const now = new Date().toISOString();
  return {
    id: id,
    createdAt: createdAt || now,
    updatedAt: now,
    store: rec.store || '',
    date: rec.date || '',
    rating: rec.rating || 0,
    passed: rec.passed || 0,
    failed: rec.failed || 0,
    critical: rec.critical || 0,
    state: rec.state || {},
  };
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  let parsedOk = true;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch (e) { parsedOk = false; }
  if (!parsedOk) return send(res, 400, 'Bad request');

  // Public health check (no auth) for the host platform
  if (pathname === '/api/health') return sendJson(res, 200, { ok: true, version: '1.0', cloud: true });

  if (!authOk(req)) {
    res.writeHead(401, {
      'WWW-Authenticate': 'Basic realm="DM Store Audit", charset="UTF-8"',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    return res.end('Authentication required');
  }

  const method = req.method;

  if (pathname === '/api/info') {
    const urls = PUBLIC_URL ? [PUBLIC_URL.replace(/\/$/, '') + '/'] : [];
    return sendJson(res, 200, { cloud: true, lan: true, urls: urls, port: PORT, version: '1.0' });
  }

  if (pathname === '/api/audits') {
    if (method === 'GET') {
      return listRecords((list) => sendJson(res, 200, list.map(meta)));
    }
    if (method === 'POST') {
      return readBody(req, (body) => {
        let rec;
        try { rec = JSON.parse(body || '{}'); } catch (e) { return sendJson(res, 400, { error: 'bad json' }); }
        const id = crypto.randomUUID();
        const obj = clean(rec, id);
        fs.writeFileSync(recFile(id), JSON.stringify(obj), 'utf8');
        sendJson(res, 200, obj);
      });
    }
    return sendJson(res, 405, { error: 'method not allowed' });
  }

  const m = pathname.match(/^\/api\/audits\/([^\/]+)$/);
  if (m) {
    const id = safeId(m[1]);
    const file = recFile(id);
    if (method === 'GET') {
      if (fs.existsSync(file)) {
        try { return sendJson(res, 200, JSON.parse(fs.readFileSync(file, 'utf8'))); }
        catch (e) { return sendJson(res, 500, { error: 'bad record' }); }
      }
      return sendJson(res, 404, { error: 'not found' });
    }
    if (method === 'DELETE') {
      try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch (e) {}
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'PUT') {
      return readBody(req, (body) => {
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'not found' });
        let rec;
        try { rec = JSON.parse(body || '{}'); } catch (e) { return sendJson(res, 400, { error: 'bad json' }); }
        let old = {};
        try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
        const obj = clean(rec, id, old.createdAt);
        fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
        sendJson(res, 200, obj);
      });
    }
    return sendJson(res, 405, { error: 'method not allowed' });
  }

  // ---- static files ----
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { rel = '/'; }
  if (rel === '/' || rel === '') rel = '/renderer.html';
  const full = path.resolve(path.join(APP_DIR, path.normalize(rel).replace(/^[\/\\]+/, '')));
  if (full !== APP_DIR && !full.startsWith(APP_DIR + path.sep)) {
    return send(res, 403, 'Forbidden');
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      const idx = path.join(APP_DIR, 'renderer.html');
      if (fs.existsSync(idx)) return send(res, 200, fs.readFileSync(idx), 'text/html; charset=utf-8');
      return send(res, 404, 'Not found');
    }
    const ext = path.extname(full).toLowerCase();
    send(res, 200, fs.readFileSync(full), MIME[ext] || 'application/octet-stream');
  });
});

server.listen(PORT, () => {
  console.log('DM Store Audit cloud running on port ' + PORT);
  console.log('  APP_DIR : ' + APP_DIR);
  console.log('  DATA_DIR: ' + DATA_DIR);
  console.log('  Auth    : ' + (PASS ? 'enabled (user: ' + USER + ')' : 'DISABLED — set APP_USER/APP_PASSWORD'));
});
