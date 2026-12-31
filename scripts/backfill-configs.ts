// One-off: fill cars.config_id (FINN card) from the raw files still on disk, then the attribute
// fallback for everything else.  node --no-warnings scripts/backfill-configs.ts
import fs from "node:fs";
const { openDb } = await import("../lib/db.ts");
const { colorGroups } = await import("../lib/ingest/record.ts");
const { assignFallbackConfigs } = await import("../lib/ingest/configGroups.ts");

const db = openDb();
const files = (db.prepare("SELECT path, snapshot_ts FROM files WHERE status = 'ok' ORDER BY snapshot_ts").all() as { path: string; snapshot_ts: string }[])
  .filter((f) => !f.path.startsWith("/Volumes/") && fs.existsSync(f.path)); // NAS paths: stat can hang when the share is gone
const latest = new Map<string, string>();
for (const f of files) {
  const data = JSON.parse(fs.readFileSync(f.path, "utf8"));
  const results = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(results)) continue;
  for (const [k, g] of colorGroups(results)) latest.set(k, g); // newest snapshot wins
}
db.exec("BEGIN IMMEDIATE");
db.exec("UPDATE cars SET config_id = NULL");
const upd = db.prepare("UPDATE cars SET config_id = ? WHERE car_id = ?");
let n = 0;
for (const [k, g] of latest) n += Number(upd.run(g, k).changes);
db.exec("COMMIT");
console.log(`from ${files.length} raw files: ${n} cars in ${new Set(latest.values()).size} FINN cards`);
console.log(`fallback (attributes): ${assignFallbackConfigs(db)} cars`);
const s = db.prepare("SELECT count(*) cars, count(DISTINCT config_id) cards FROM cars").get();
console.log(s);
db.close();
