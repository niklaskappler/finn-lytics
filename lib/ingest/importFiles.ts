// Import raw JSON files into files / snapshots / cars / obs. Strip-types compatible.
import fs from "node:fs";
import crypto from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { RawFile } from "./discover.ts";
import { toCarRow, toObsRow, variantRows, colorGroups, num } from "./record.ts";
import type { CarRow, ObsRow } from "./record.ts";
import { nowIso } from "./status.ts";

export type ImportStats = {
  files_seen: number;
  files_new: number;
  files_duplicate: number;
  files_error: number;
  files_unchanged: number;
  snapshots_touched: number;
  min_touched_ts: string | null;
  bytes: number;
};

export type ImportOptions = {
  quiet?: boolean;
  onProgress?: (done: number, total: number) => void;
};

const OBS_COLS = [
  "availability", "available_from", "lead_days", "msrp", "min_b2c", "min_b2b",
  "b2c_6", "b2c_12", "b2c_18", "b2c_24", "b2b_6", "b2b_12", "b2b_18", "b2b_24",
  "prices_json", "terms", "extra_km_price", "km_json", "dp_amount", "dp_discount", "dp_min_b2c", "dp_min_b2b", "dp_prices_json", "dp_source",
  "default_term", "label", "groups", "list_price", "shown_as",
] as const;
const CAR_COLS = [
  "slug", "uid", "brand", "model", "trim_name", "equipment_line", "model_year", "cartype", "fuel",
  "gearshift", "power", "engine", "ev_range", "consumption", "co2", "seats", "doors", "drive",
  "color", "color_hex", "interior_color", "is_refurbished", "picture", "attrs_json",
] as const;

function fmtDur(s: number): string {
  if (!Number.isFinite(s)) return "?";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}h${String(m).padStart(2, "0")}m` : m ? `${m}m${String(sec).padStart(2, "0")}s` : `${sec}s`;
}

export function importFiles(db: DatabaseSync, files: RawFile[], opts: ImportOptions = {}): ImportStats {
  const stats: ImportStats = {
    files_seen: files.length, files_new: 0, files_duplicate: 0, files_error: 0,
    files_unchanged: 0, snapshots_touched: 0, min_touched_ts: null, bytes: 0,
  };

  // ---- incremental filter
  const known = new Map<string, { size: number; mtime: number }>();
  for (const r of db.prepare("SELECT path, size, mtime FROM files").iterate() as Iterable<any>) {
    known.set(r.path, { size: r.size, mtime: r.mtime });
  }
  const todo = files.filter((f) => {
    const k = known.get(f.path);
    if (k && k.size === f.size && Math.abs(k.mtime - f.mtime) < 1) {
      stats.files_unchanged++;
      return false;
    }
    return true;
  });
  known.clear();
  const total = todo.length;
  const totalBytes = todo.reduce((a, f) => a + f.size, 0);
  if (!total) return stats;

  // ---- statements
  const insSnap = db.prepare("INSERT INTO snapshots(ts, day) VALUES(?, ?) ON CONFLICT(ts) DO NOTHING");
  const getSnap = db.prepare("SELECT id FROM snapshots WHERE ts = ?");
  const findOk = db.prepare("SELECT 1 FROM files WHERE snapshot_ts = ? AND hash = ? AND status = 'ok' LIMIT 1");
  const insFile = db.prepare(
    `INSERT OR REPLACE INTO files(path, actor, snapshot_ts, size, mtime, hash, status, n_results, total_results, ingested_at, error)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insObs = db.prepare(
    `INSERT OR REPLACE INTO obs(snapshot_id, car_id, ${OBS_COLS.join(",")}) VALUES(?,?,${OBS_COLS.map(() => "?").join(",")})`,
  );
  const upCar = db.prepare(
    `INSERT INTO cars(car_id, ${CAR_COLS.join(",")}, first_seen, last_seen) VALUES(?,${CAR_COLS.map(() => "?").join(",")},?,?)
     ON CONFLICT(car_id) DO UPDATE SET ${CAR_COLS.map((c) => `${c}=excluded.${c}`).join(",")},
       first_seen = min(cars.first_seen, excluded.first_seen), last_seen = max(cars.last_seen, excluded.last_seen)`,
  );
  // a colour variant never overwrites attributes that came from a listed record
  const upVariant = db.prepare(
    `INSERT INTO cars(car_id, ${CAR_COLS.join(",")}, first_seen, last_seen) VALUES(?,${CAR_COLS.map(() => "?").join(",")},?,?)
     ON CONFLICT(car_id) DO UPDATE SET slug = excluded.slug, color = coalesce(excluded.color, cars.color),
       color_hex = coalesce(excluded.color_hex, cars.color_hex),
       -- same configuration as the listed card: its (newer) attributes apply, colour/picture are the variant's own
       attrs_json = CASE WHEN excluded.last_seen >= cars.last_seen THEN excluded.attrs_json ELSE cars.attrs_json END,
       picture = CASE WHEN excluded.last_seen >= cars.last_seen THEN coalesce(excluded.picture, cars.picture) ELSE cars.picture END,
       first_seen = min(cars.first_seen, excluded.first_seen), last_seen = max(cars.last_seen, excluded.last_seen)`,
  );
  const upSlug = db.prepare(
    `INSERT INTO car_slugs(slug, car_id, first_seen, last_seen) VALUES(?,?,?,?)
     ON CONFLICT(slug) DO UPDATE SET car_id = CASE WHEN excluded.last_seen >= car_slugs.last_seen THEN excluded.car_id ELSE car_slugs.car_id END,
       first_seen = min(car_slugs.first_seen, excluded.first_seen), last_seen = max(car_slugs.last_seen, excluded.last_seen)`,
  );
  const setGroup = db.prepare("UPDATE cars SET config_id = ? WHERE car_id = ? AND last_seen <= ?");
  const upFirst = db.prepare("UPDATE cars SET first_seen = min(first_seen, ?) , last_seen = max(last_seen, ?) WHERE car_id = ?");
  const snapAgg = db.prepare(
    `UPDATE snapshots SET
       n_cars = (SELECT count(*) FROM obs WHERE snapshot_id = $id AND shown_as IS NULL),
       n_variants = (SELECT count(*) FROM obs WHERE snapshot_id = $id AND shown_as IS NOT NULL),
       total_results = (SELECT max(total_results) FROM files WHERE snapshot_ts = $ts AND status = 'ok'),
       n_files = (SELECT count(*) FROM files WHERE snapshot_ts = $ts AND status IN ('ok','duplicate'))
     WHERE id = $id`,
  );
  const snapCov = db.prepare(
    `UPDATE snapshots SET coverage = CASE WHEN total_results > 0 THEN round(n_cars * 1.0 / total_results, 4) END,
       complete = CASE WHEN total_results > 0 AND n_cars * 1.0 / total_results >= 0.95 THEN 1 ELSE 0 END
     WHERE id = ?`,
  );

  const carSeen = new Map<string, { first: string; last: string }>();
  for (const r of db.prepare("SELECT car_id, first_seen, last_seen FROM cars").iterate() as Iterable<any>) {
    carSeen.set(r.car_id, { first: r.first_seen, last: r.last_seen });
  }

  const runHashes = new Set<string>();
  const t0 = Date.now();
  let lastPrint = 0;
  let done = 0;
  let doneBytes = 0;

  const progress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastPrint < 1000) return;
    lastPrint = now;
    opts.onProgress?.(done, total);
    if (opts.quiet) return;
    const el = (now - t0) / 1000;
    const fps = done / Math.max(el, 0.001);
    const bps = doneBytes / Math.max(el, 0.001);
    const eta = (totalBytes - doneBytes) / Math.max(bps, 1);
    process.stdout.write(
      `\r  ${done}/${total} files  ${fps.toFixed(0)} files/s  ${(bps / 1e6).toFixed(1)} MB/s  ETA ${fmtDur(eta)}   `,
    );
  };

  let i = 0;
  while (i < todo.length) {
    const ts = todo[i].snapshotTs;
    let j = i;
    while (j < todo.length && todo[j].snapshotTs === ts) j++;
    const group = todo.slice(i, j);
    i = j;

    const day = ts.slice(0, 10);
    const obsMap = new Map<string, ObsRow>();
    const carMap = new Map<string, CarRow>();
    const varObs = new Map<string, ObsRow>();
    const varCar = new Map<string, CarRow>();
    let sawColorList = false;
    const groups = new Map<string, string>();
    db.exec("BEGIN");
    try {
      insSnap.run(ts, day);
      const snapId = (getSnap.get(ts) as { id: number }).id;
      const ingestedAt = nowIso();
      for (const f of group) {
        let buf: Buffer;
        let hash: string | null = null;
        try {
          buf = fs.readFileSync(f.path);
          hash = crypto.createHash("md5").update(buf).digest("hex");
        } catch (e) {
          insFile.run(f.path, f.actor, ts, f.size, f.mtime, null, "error", null, null, ingestedAt, String((e as Error).message ?? e));
          stats.files_error++;
          done++;
          doneBytes += f.size;
          continue;
        }
        const key = ts + "|" + hash;
        if (runHashes.has(key) || findOk.get(ts, hash)) {
          insFile.run(f.path, f.actor, ts, f.size, f.mtime, hash, "duplicate", null, null, ingestedAt, null);
          stats.files_duplicate++;
          done++;
          doneBytes += f.size;
          progress();
          continue;
        }
        try {
          const data = JSON.parse(buf.toString("utf8"));
          const results: any[] = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : null as any;
          if (!results) throw new Error("no results[] array");
          const totalResults = Array.isArray(data) ? null : num(data.total_results);
          let n = 0;
          for (const r of results) {
            if (!r || typeof r !== "object" || r.id === undefined || r.id === null) continue;
            const car = toCarRow(r);
            obsMap.set(car.car_id, toObsRow(r, day));
            carMap.set(car.car_id, car);
            if (Array.isArray(r.color_list)) {
              sawColorList = true;
              for (const v of variantRows(r, car, day)) {
                if (!varObs.has(v.car.car_id)) {
                  varObs.set(v.car.car_id, v.obs);
                  varCar.set(v.car.car_id, v.car);
                }
              }
            }
            n++;
          }
          for (const [k, g] of colorGroups(results)) groups.set(k, g);
          insFile.run(f.path, f.actor, ts, f.size, f.mtime, hash, "ok", n, totalResults, ingestedAt, null);
          runHashes.add(key);
          stats.files_new++;
        } catch (e) {
          insFile.run(f.path, f.actor, ts, f.size, f.mtime, hash, "error", null, null, ingestedAt, String((e as Error).message ?? e));
          stats.files_error++;
        }
        done++;
        doneBytes += f.size;
        progress();
      }

      // colour variants only where the configuration is not a listed card itself
      let nVar = 0;
      for (const [k, o] of varObs) {
        if (obsMap.has(k)) continue;
        insObs.run(snapId, o.car_id, ...(OBS_COLS.map((c) => o[c]) as never[]));
        const c = varCar.get(k)!;
        upVariant.run(c.car_id, ...(CAR_COLS.map((x) => c[x]) as never[]), ts, ts);
        upSlug.run(c.slug, c.car_id, ts, ts);
        const s = carSeen.get(k);
        carSeen.set(k, { first: s ? (s.first < ts ? s.first : ts) : ts, last: s ? (s.last > ts ? s.last : ts) : ts });
        nVar++;
      }
      void nVar;
      for (const o of obsMap.values()) {
        insObs.run(snapId, o.car_id, ...(OBS_COLS.map((c) => o[c]) as never[]));
      }
      for (const c of carMap.values()) {
        upSlug.run(c.slug, c.car_id, ts, ts);
        const s = carSeen.get(c.car_id);
        if (!s || ts >= s.last) {
          upCar.run(c.car_id, ...(CAR_COLS.map((k) => c[k]) as never[]), ts, ts);
          carSeen.set(c.car_id, { first: s ? (s.first < ts ? s.first : ts) : ts, last: ts });
        } else if (ts < s.first) {
          upFirst.run(ts, ts, c.car_id);
          s.first = ts;
        }
      }
      // card membership as of the newest snapshot that contained the car
      for (const [k, g] of groups) setGroup.run(g, k, ts);
      snapAgg.run({ id: snapId, ts });
      if (sawColorList) db.prepare("UPDATE snapshots SET has_variants = 1 WHERE id = ?").run(snapId);
      snapCov.run(snapId);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (obsMap.size === 0) continue;
    stats.snapshots_touched++;
    if (stats.min_touched_ts === null || ts < stats.min_touched_ts) stats.min_touched_ts = ts;
  }
  stats.bytes = doneBytes;
  progress(true);
  if (!opts.quiet) process.stdout.write("\n");
  return stats;
}

export { fmtDur };
export type { StatementSync };
