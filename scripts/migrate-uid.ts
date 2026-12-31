// One-off migration: identify offers by FINN uid instead of the textual result id and add
// colour variants (color_list). Run with the server stopped:
//   node --no-warnings scripts/migrate-uid.ts [--no-backup]
//
// 1. backup (VACUUM INTO db/backup-pre-uid.db)
// 2. car_slugs <- every old car_id; cars re-keyed to String(uid) (latest record per uid wins)
// 3. obs / alert_rules / alert_hits re-keyed (duplicate uid in one snapshot: first row kept)
// 4. raw files still on disk are re-imported so their snapshots get colour variants
// 5. full timeline rebuild; alerts watermark moved to "now" (no push storm for rebuilt history)
import fs from "node:fs";
import path from "node:path";

const { openDb, DB_PATH, PROJECT_ROOT, setMeta } = await import("../lib/db.ts");
const { discoverFiles } = await import("../lib/ingest/discover.ts");
const { importFiles } = await import("../lib/ingest/importFiles.ts");
const { runTimeline } = await import("../lib/ingest/timeline.ts");

const args = new Set(process.argv.slice(2));
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${m}`);

const db = openDb();
db.exec("PRAGMA busy_timeout = 60000;");

const done = (db.prepare("SELECT value FROM meta WHERE key = 'migrated_uid'").get() as { value: string } | undefined)?.value;
if (done) {
  log(`already migrated (${done}); nothing to do`);
  process.exit(0);
}

if (!args.has("--no-backup")) {
  const bak = path.join(path.dirname(DB_PATH), "backup-pre-uid.db");
  if (fs.existsSync(bak)) fs.rmSync(bak);
  log(`backup -> ${bak}`);
  db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`);
  log("backup done");
}

db.exec("BEGIN IMMEDIATE");
try {
  // ---- slugs
  db.exec(`INSERT OR IGNORE INTO car_slugs(slug, car_id, first_seen, last_seen)
           SELECT car_id, coalesce(CAST(uid AS TEXT), car_id), first_seen, last_seen FROM cars`);
  db.exec(`CREATE TEMP TABLE idmap AS SELECT car_id AS old, coalesce(CAST(uid AS TEXT), car_id) AS new FROM cars`);
  db.exec(`CREATE UNIQUE INDEX temp.idmap_old ON idmap(old)`);
  log(`slugs: ${(db.prepare("SELECT count(*) n FROM car_slugs").get() as { n: number }).n}`);

  // ---- cars: latest record per uid, first_seen = min, slug = its old id
  const cols = (db.prepare("PRAGMA table_info(cars)").all() as { name: string }[]).map((c) => c.name);
  const attrCols = cols.filter((c) => !["car_id", "slug", "first_seen", "last_seen"].includes(c));
  db.exec(`CREATE TABLE cars_new AS SELECT * FROM cars WHERE 0`);
  db.exec(`
    INSERT INTO cars_new(car_id, slug, ${attrCols.join(",")}, first_seen, last_seen)
    SELECT m.new, c.car_id, ${attrCols.map((x) => "c." + x).join(",")},
           (SELECT min(c2.first_seen) FROM cars c2 JOIN idmap m2 ON m2.old = c2.car_id WHERE m2.new = m.new),
           (SELECT max(c2.last_seen)  FROM cars c2 JOIN idmap m2 ON m2.old = c2.car_id WHERE m2.new = m.new)
    FROM cars c JOIN idmap m ON m.old = c.car_id
    WHERE c.car_id = (SELECT c3.car_id FROM cars c3 JOIN idmap m3 ON m3.old = c3.car_id
                      WHERE m3.new = m.new ORDER BY c3.last_seen DESC, c3.car_id LIMIT 1)`);
  const nOld = (db.prepare("SELECT count(*) n FROM cars").get() as { n: number }).n;
  db.exec(`DROP TABLE cars`);
  db.exec(`CREATE TABLE cars (
    car_id TEXT PRIMARY KEY, slug TEXT,
    uid INTEGER, brand TEXT, model TEXT, trim_name TEXT, equipment_line TEXT,
    model_year TEXT, cartype TEXT, fuel TEXT, gearshift TEXT, power INTEGER,
    engine TEXT, ev_range TEXT, consumption REAL, co2 INTEGER, seats TEXT, doors TEXT,
    drive TEXT, color TEXT, color_hex TEXT, interior_color TEXT,
    is_refurbished INTEGER, picture TEXT, first_seen TEXT, last_seen TEXT, attrs_json TEXT)`);
  const keep = ["car_id", "slug", ...attrCols, "first_seen", "last_seen"];
  db.exec(`INSERT INTO cars(${keep.join(",")}) SELECT ${keep.join(",")} FROM cars_new`);
  db.exec(`DROP TABLE cars_new; CREATE INDEX IF NOT EXISTS cars_brand_model ON cars(brand, model);`);
  log(`cars: ${nOld} ids -> ${(db.prepare("SELECT count(*) n FROM cars").get() as { n: number }).n} uids`);

  // ---- obs: copy into a re-keyed table (duplicate uid within one snapshot: first row kept)
  const obsSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='obs'").get() as { sql: string }).sql;
  const obsCols = (db.prepare("PRAGMA table_info(obs)").all() as { name: string }[]).map((c) => c.name);
  db.exec(obsSql.replace(/CREATE TABLE\s+("?obs"?)/i, "CREATE TABLE obs_new"));
  const nObs = db.prepare(`INSERT OR IGNORE INTO obs_new(${obsCols.join(",")})
    SELECT ${obsCols.map((c) => (c === "car_id" ? "coalesce(m.new, o.car_id)" : "o." + c)).join(",")}
      FROM obs o LEFT JOIN idmap m ON m.old = o.car_id ORDER BY o.snapshot_id, (m.new = o.car_id) DESC`).run().changes;
  const nBefore = (db.prepare("SELECT count(*) n FROM obs").get() as { n: number }).n;
  db.exec("DROP TABLE obs; ALTER TABLE obs_new RENAME TO obs; CREATE INDEX IF NOT EXISTS obs_car ON obs(car_id, snapshot_id);");
  log(`obs re-keyed: ${nBefore} -> ${nObs} rows`);

  // ---- alerts
  db.exec(`UPDATE alert_rules SET car_id = (SELECT new FROM idmap WHERE old = alert_rules.car_id)
           WHERE car_id IN (SELECT old FROM idmap)`);
  db.exec(`UPDATE alert_hits SET car_id = (SELECT new FROM idmap WHERE old = alert_hits.car_id)
           WHERE car_id IN (SELECT old FROM idmap)`);
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}

// ---- re-import raw files still on disk (adds colour variants to those snapshots)
const files = discoverFiles({ projectRoot: PROJECT_ROOT }).filter((f: { path: string }) => fs.existsSync(f.path));
const snapTs = [...new Set(files.map((f: { snapshotTs: string }) => f.snapshotTs))] as string[];
log(`re-import ${files.length} files on disk (${snapTs.length} snapshots)`);
db.exec("BEGIN IMMEDIATE");
const delObs = db.prepare("DELETE FROM obs WHERE snapshot_id = (SELECT id FROM snapshots WHERE ts = ?)");
const delFiles = db.prepare("DELETE FROM files WHERE snapshot_ts = ?");
for (const ts of snapTs) {
  delObs.run(ts);
  delFiles.run(ts);
}
db.exec("COMMIT");
const st = importFiles(db, files, { quiet: false });
log(`import: ${st.files_new} new, ${st.files_duplicate} dup, ${st.files_error} errors`);

// ---- timeline + alerts watermark
db.exec("DELETE FROM ingest_timeline_state");
setMeta("timeline_checkpoint", "", db);
const tl = runTimeline(db, { full: true });
log(`timeline: ${tl.events_new} events, ${tl.daily_rows} daily rows, suppressed ${JSON.stringify(tl.suppressed)}`);
const newest = (db
  .prepare(`SELECT max(m) m FROM (SELECT max(ts, coalesce(json_extract(details, '$.confirmed_ts'), '')) m FROM events)`)
  .get() as { m: string | null }).m;
setMeta("alerts_through_ts", newest ?? "0000", db);
setMeta("migrated_uid", new Date().toISOString(), db);
log("done");
db.close();
