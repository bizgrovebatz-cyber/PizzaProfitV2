import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { BONUS_GOALS } from './metrics.js';

// The five Iowa stores the app starts with. More can be added from the Stores page.
export const SEED_STORES = [
  { number: '1712', town: 'Adel', area: 'Iowa' },
  { number: '1717', town: 'Carroll', area: 'Iowa' },
  { number: '1731', town: 'Norwalk', area: 'Iowa' },
  { number: '1777', town: 'Creston', area: 'Iowa' },
  { number: '1785', town: 'Perry', area: 'Iowa' },
];

const TOWN_POINTS = [
  ['1712', 41.6142, -94.0174], // Adel
  ['1717', 42.0658, -94.8669], // Carroll
  ['1731', 41.4758, -93.6791], // Norwalk
  ['1777', 41.0586, -94.3614], // Creston
  ['1785', 41.8386, -94.1075], // Perry
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  town TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'dm', 'gm')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_stores (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, store_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  report TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  stores_imported INTEGER NOT NULL,
  stores_skipped INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per store, report and date range. Uploading the same range again replaces it.
CREATE TABLE IF NOT EXISTS report_rows (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  report TEXT NOT NULL CHECK (report IN ('summary', 'costs')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  data TEXT NOT NULL,
  upload_id INTEGER REFERENCES uploads(id) ON DELETE SET NULL,
  UNIQUE (store_id, report, start_date, end_date)
);
CREATE INDEX IF NOT EXISTS report_rows_dates ON report_rows (start_date, end_date);

-- store_id 0 means the goal applies to every store; a store's own goal wins.
CREATE TABLE IF NOT EXISTS goals (
  store_id INTEGER NOT NULL,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  PRIMARY KEY (store_id, metric)
);

-- Local events and competitor deals. One row per store, so each store gets its own percent.
-- Only approved rows change the forecast.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'competitor')),
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  suggested_pct REAL NOT NULL DEFAULT 0,
  pct REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
  found_by TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS events_dates ON events (start_date, end_date);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Store visits. kind 'dm' is a DM visit; 'self' is a GM scoring their own store, kept apart.
-- form is a copy of the OA form used, so later form changes leave old visits alone.
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dm', 'self')),
  type TEXT NOT NULL DEFAULT 'full' CHECK (type IN ('full', 'quick', 'fse')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'done')),
  visit_date TEXT NOT NULL,
  manager TEXT NOT NULL DEFAULT '',
  notes_store TEXT NOT NULL DEFAULT '',
  notes_private TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL,
  score INTEGER,
  stars INTEGER,
  criticals INTEGER,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS visits_store ON visits (store_id, kind, status, visit_date);

-- section: oa (scored), critical, focus (DM checklist, unscored), iowa (food safety, unscored), followup (last visit's items)
CREATE TABLE IF NOT EXISTS visit_answers (
  visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  section TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (visit_id, item_key)
);

CREATE TABLE IF NOT EXISTS action_items (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  section TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixed', 'closed')),
  fixed_note TEXT NOT NULL DEFAULT '',
  fixed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  fixed_at TEXT,
  closed_visit_id INTEGER REFERENCES visits(id) ON DELETE SET NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS action_items_store ON action_items (store_id, status);

-- Photos for a visit item, or for an action item marked fixed.
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  visit_id INTEGER REFERENCES visits(id) ON DELETE CASCADE,
  item_key TEXT,
  action_item_id INTEGER REFERENCES action_items(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS photos_visit ON photos (visit_id, item_key);

-- ServSafe manager certificates (kind cfpm) and food licenses (kind license).
CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cfpm', 'license')),
  holder TEXT NOT NULL DEFAULT '',
  number TEXT NOT NULL DEFAULT '',
  expires_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Private notes about a store's GM. Only DMs and the owner see them.
CREATE TABLE IF NOT EXISTS gm_notes (
  id INTEGER PRIMARY KEY,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS gm_notes_store ON gm_notes (store_id, id);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  const insert = db.prepare('INSERT OR IGNORE INTO stores (number, town, area) VALUES (?, ?, ?)');
  const count = db.prepare('SELECT COUNT(*) AS n FROM stores').get().n;
  if (count === 0) for (const s of SEED_STORES) insert.run(s.number, s.town, s.area);
  migrate(db);
  seedGoalsOnce(db);
  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Adds the 2027 bonus goals the first time the app runs. After that the owner edits them on the Goals page.
function seedGoalsOnce(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'goals_seeded'").get()) return;
  const ins = db.prepare('INSERT OR REPLACE INTO goals (store_id, metric, value) VALUES (?, ?, ?)');
  for (const g of BONUS_GOALS) {
    const storeId = g.store === 0 ? 0 : db.prepare('SELECT id FROM stores WHERE number = ?').get(g.store)?.id;
    if (storeId !== undefined) ins.run(storeId, g.metric, g.value);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('goals_seeded', '1')").run();
}

function hasColumn(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

// Changes to tables that already exist in a running app.
function migrate(db) {
  if (!hasColumn(db, 'stores', 'forecast_recent_only')) {
    db.exec('ALTER TABLE stores ADD COLUMN forecast_recent_only INTEGER NOT NULL DEFAULT 0');
    // Carroll opened in 2025, so last year's sales aren't a fair guide yet.
    db.prepare("UPDATE stores SET forecast_recent_only = 1 WHERE number = '1717'").run();
  }
  if (!hasColumn(db, 'stores', 'email')) {
    db.exec("ALTER TABLE stores ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  }
  if (!hasColumn(db, 'visits', 'type')) {
    // full OA, quick visit, or food safety only. Visits before this were all full OAs.
    db.exec("ALTER TABLE visits ADD COLUMN type TEXT NOT NULL DEFAULT 'full' CHECK (type IN ('full', 'quick', 'fse'))");
  }
  if (!hasColumn(db, 'stores', 'lat')) {
    db.exec('ALTER TABLE stores ADD COLUMN lat REAL');
    db.exec('ALTER TABLE stores ADD COLUMN lon REAL');
    // Town centers, for the weather forecast. The owner can change them on the Stores page.
    const at = db.prepare('UPDATE stores SET lat = ?, lon = ? WHERE number = ?');
    for (const [n, lat, lon] of TOWN_POINTS) at.run(lat, lon, n);
  }
}
