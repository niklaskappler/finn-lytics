// Shared SQLite access for finn-lytics (UI + importer).
// Uses Node's built-in `node:sqlite` (no native deps). Plain TS that Node can run
// directly with type stripping: no enums, no parameter properties, `.ts` imports.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const PROJECT_ROOT = process.env.FINN_ROOT ?? process.cwd();
export const DB_PATH =
  process.env.FINN_DB ?? path.join(PROJECT_ROOT, "db", "finnlytics.db");

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- every raw JSON file seen by the importer
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  actor TEXT,                 -- finn-b2b-portal | ops_b2c_customerportal | NULL (old files)
  snapshot_ts TEXT,           -- hour bucket 'YYYY-MM-DD HH:00' (local time from file name)
  size INTEGER, mtime REAL,
  hash TEXT,                  -- md5 of bytes; identical b2b/b2c files are stored once
  status TEXT,                -- ok | duplicate | error | skipped
  n_results INTEGER, total_results INTEGER,
  ingested_at TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS files_snap_hash ON files(snapshot_ts, hash);

-- one row per scraped hour
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY,
  ts TEXT UNIQUE NOT NULL,    -- 'YYYY-MM-DD HH:00'
  day TEXT NOT NULL,          -- 'YYYY-MM-DD'
  total_results INTEGER,      -- catalogue size reported by the API
  n_cars INTEGER,             -- distinct cars captured
  coverage REAL,              -- n_cars / total_results
  complete INTEGER,           -- coverage >= 0.95 -> usable for added/removed detection
  n_files INTEGER,
  n_variants INTEGER,         -- colour variants seen only in color_list (not counted in n_cars)
  has_variants INTEGER NOT NULL DEFAULT 0  -- 1 = color_list was parsed for this snapshot
);

-- one row per offer = configuration incl. colour, keyed by FINN's uid (as text, e.g. '44954').
-- slug = latest FINN result id ('tesla-model3-44954-stealthgrey'); it can change, the uid not.
CREATE TABLE IF NOT EXISTS cars (
  car_id TEXT PRIMARY KEY,
  slug TEXT,
  config_id TEXT,             -- FINN card = colour group (color_list); id = lowest uid in the group
  uid INTEGER, brand TEXT, model TEXT, trim_name TEXT, equipment_line TEXT,
  model_year TEXT, cartype TEXT, fuel TEXT, gearshift TEXT, power INTEGER,
  engine TEXT, ev_range TEXT, consumption REAL, co2 INTEGER, seats TEXT, doors TEXT,
  drive TEXT, color TEXT, color_hex TEXT, interior_color TEXT,
  is_refurbished INTEGER, picture TEXT,
  first_seen TEXT, last_seen TEXT,  -- snapshot ts
  attrs_json TEXT                   -- latest raw record minus heavy fields (pictures, color_list...)
);
CREATE INDEX IF NOT EXISTS cars_brand_model ON cars(brand, model);

-- every FINN slug ever seen -> car_id (old links / renamed colours)
CREATE TABLE IF NOT EXISTS car_slugs (
  slug TEXT PRIMARY KEY, car_id TEXT NOT NULL, first_seen TEXT, last_seen TEXT
);
CREATE INDEX IF NOT EXISTS car_slugs_car ON car_slugs(car_id);

-- hourly observation of an offer
CREATE TABLE IF NOT EXISTS obs (
  snapshot_id INTEGER NOT NULL,
  car_id TEXT NOT NULL,
  availability INTEGER,       -- units available
  available_from TEXT,        -- 'YYYY-MM-DD'
  lead_days INTEGER,          -- available_from - snapshot day
  msrp REAL,                  -- list price (UPE)
  min_b2c REAL, min_b2b REAL, -- cheapest monthly price over all terms ("ab"-Preis)
  b2c_6 REAL, b2c_12 REAL, b2c_18 REAL, b2c_24 REAL,   -- gross monthly price per term
  b2b_6 REAL, b2b_12 REAL, b2b_18 REAL, b2b_24 REAL,   -- net monthly price per term
  prices_json TEXT,           -- all b2c_*/b2b_* keys incl. other terms and *_old strike-through prices
  terms TEXT,                 -- available terms, e.g. '6,12,24'
  extra_km_price REAL,
  km_json TEXT,               -- {"extra_500":0,"extra_1000":19,...}
  dp_amount REAL, dp_discount REAL,  -- downpayment fixed amount / discount
  dp_min_b2c REAL, dp_min_b2b REAL,  -- cheapest price WITH down payment (= finn.com headline "ab … €")
  dp_prices_json TEXT,               -- downpayment_prices.available_price_list
  dp_source TEXT,                    -- 'api' (delivered) | 'derived' (price − (amount+discount)/term)
  default_term INTEGER,
  label TEXT,                 -- product_label.label (trimmed), e.g. 'Reduziert'
  groups TEXT,                -- product_group joined with ',' (promo campaigns)
  list_price REAL,            -- price in the colour picker (color_list.pricing)
  shown_as TEXT,              -- car_id of the listed card if this is only a colour option, else NULL
  PRIMARY KEY (snapshot_id, car_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS obs_car ON obs(car_id, snapshot_id);

-- change log, derived from obs in chronological order
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL, day TEXT NOT NULL, snapshot_id INTEGER,
  type TEXT NOT NULL,
  -- car_added | car_removed | model_added | model_removed | brand_added | brand_removed
  -- price_change | msrp_change | label_change | terms_change | sold_out | back_in_stock
  -- promo_started | promo_ended
  car_id TEXT, brand TEXT, model TEXT,
  field TEXT,                 -- e.g. 'min_b2c', 'b2c_12', 'label', promo name for promo_*
  old_value TEXT, new_value TEXT,
  pct REAL,                   -- relative change for numeric fields ((new-old)/old*100)
  details TEXT                -- JSON with extra info (all changed terms, relisted, counts...)
);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS events_type ON events(type, ts);
CREATE INDEX IF NOT EXISTS events_car ON events(car_id, ts);
CREATE INDEX IF NOT EXISTS events_brand ON events(brand, model, ts);

-- daily aggregate per offer (last value of the day); missing days stay missing (no interpolation by default)
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL, car_id TEXT NOT NULL,
  brand TEXT, model TEXT, fuel TEXT,
  n_obs INTEGER,              -- hourly observations that day (0 only if FINN_INTERPOLATE_DAYS > 0 filled the day)
  availability INTEGER, avail_min INTEGER, avail_max INTEGER,
  units_out INTEGER,          -- sum of availability decreases (demand proxy)
  units_in INTEGER,           -- sum of availability increases (restock)
  min_b2c REAL, min_b2b REAL,
  b2c_6 REAL, b2c_12 REAL, b2c_18 REAL, b2c_24 REAL,
  b2b_6 REAL, b2b_12 REAL, b2b_18 REAL, b2b_24 REAL,
  msrp REAL, lead_days INTEGER, label TEXT,
  dp_min_b2c REAL,            -- price with down payment (finn.com headline)
  dp_derived INTEGER,         -- 1 = dp_min_b2c reconstructed by formula, 0 = delivered by the API
  interpolated INTEGER NOT NULL DEFAULT 0,
  as_card INTEGER NOT NULL DEFAULT 1, -- 1 = shown as the card's colour at least once that day (comparable before/after colour data)
  PRIMARY KEY (day, car_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS daily_bm ON daily(brand, model, day);
CREATE INDEX IF NOT EXISTS daily_car ON daily(car_id, day);

CREATE TABLE IF NOT EXISTS alert_rules (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  event_types TEXT NOT NULL,  -- comma separated event types
  brand TEXT, model TEXT, car_id TEXT, fuel TEXT,  -- optional filters (NULL = any)
  direction TEXT,             -- for price/msrp: 'down' | 'up' | NULL (any)
  min_pct REAL,               -- minimum |pct| for numeric changes
  max_price REAL,             -- new min_b2c must be <= this
  notify_macos INTEGER NOT NULL DEFAULT 1,  -- = "notify": Web Push to subscribed browsers (+ macOS if FINN_MACOS_NOTIFY=1)
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alert_hits (
  id INTEGER PRIMARY KEY,
  rule_id INTEGER, event_id INTEGER,
  ts TEXT, type TEXT, car_id TEXT, brand TEXT, model TEXT,
  message TEXT,               -- denormalized so hits survive event recomputation
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alert_hits_read ON alert_hits(read, ts);

-- browser Web Push subscriptions (one per browser/device that enabled notifications)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  keys_json TEXT NOT NULL,    -- {"p256dh": "...", "auth": "..."}
  locale TEXT NOT NULL DEFAULT 'de',
  user_agent TEXT,
  created_at TEXT NOT NULL,
  last_ok_at TEXT, failures INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS saved_queries (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, sql TEXT NOT NULL,
  chart_json TEXT,            -- {"type":"line"|"bar","x":"col","y":["col"]}
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
`;

function init(db: DatabaseSync, readOnly: boolean) {
  db.exec("PRAGMA busy_timeout = 15000;");
  // Schema setup needs the write lock; skip it when the DB is already initialised so the
  // UI never waits behind a long-running import.
  const ready =
    !readOnly &&
    (db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name IN ('saved_queries','alert_hits','daily','push_subscriptions')").get() as { n: number }).n === 4;
  if (!readOnly && !ready) {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    db.exec(SCHEMA);
  }
  if (!readOnly && ready) addColumns(db);
  db.exec("PRAGMA cache_size = -64000;");
}

// columns added after the first release (existing DBs)
const ADDED: [table: string, col: string, decl: string][] = [
  ["cars", "slug", "TEXT"],
  ["cars", "config_id", "TEXT"],
  ["obs", "list_price", "REAL"],
  ["obs", "shown_as", "TEXT"],
  ["snapshots", "n_variants", "INTEGER"],
  ["snapshots", "has_variants", "INTEGER NOT NULL DEFAULT 0"],
  ["daily", "as_card", "INTEGER NOT NULL DEFAULT 1"],
  ["obs", "dp_min_b2c", "REAL"],
  ["obs", "dp_min_b2b", "REAL"],
  ["obs", "dp_prices_json", "TEXT"],
  ["obs", "dp_source", "TEXT"],
  ["daily", "dp_min_b2c", "REAL"],
  ["daily", "dp_derived", "INTEGER"],
];
function addColumns(db: DatabaseSync) {
  for (const [t, c, d] of ADDED) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[];
    if (!cols.some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);
  }
  // comparable daily rows: only the colour shown on the card. Raw data before 2026-12-29 has no colour
  // lists, so counts / stock / units out over time must use this view to stay consistent.
  db.exec("CREATE VIEW IF NOT EXISTS daily_cmp AS SELECT * FROM daily WHERE as_card = 1");
  db.exec(`CREATE TABLE IF NOT EXISTS car_slugs (slug TEXT PRIMARY KEY, car_id TEXT NOT NULL, first_seen TEXT, last_seen TEXT);
           CREATE INDEX IF NOT EXISTS car_slugs_car ON car_slugs(car_id);`);
}

/** Open a fresh read-write connection (importer / scripts). Caller closes it. */
export function openDb(dbPath: string = DB_PATH): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  init(db, false);
  return db;
}

/** Open a read-only connection (SQL workbench). Caller closes it. */
export function openReadOnly(dbPath: string = DB_PATH): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  init(db, true);
  return db;
}

const g = globalThis as unknown as { __finnDb?: DatabaseSync };

/** Shared read-write connection for the Next.js server process. */
export function db(): DatabaseSync {
  if (!g.__finnDb) g.__finnDb = openDb();
  return g.__finnDb;
}

type Row = Record<string, unknown>;

// node:sqlite returns null-prototype objects; React refuses to pass those to client
// components, so rows are copied into plain objects.
export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db().prepare(sql).all(...(params as never[])).map((r) => ({ ...r })) as T[];
}
export function get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  const r = db().prepare(sql).get(...(params as never[]));
  return (r ? { ...r } : undefined) as T | undefined;
}
export function run(sql: string, ...params: unknown[]) {
  return db().prepare(sql).run(...(params as never[]));
}

export function getMeta(key: string, conn: DatabaseSync = db()): string | null {
  const r = conn.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return r?.value ?? null;
}
export function setMeta(key: string, value: string, conn: DatabaseSync = db()) {
  conn
    .prepare(
      "INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}
