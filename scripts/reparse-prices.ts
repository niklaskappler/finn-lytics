export {};
// In-place reparse of the price fields of existing observations with the current parser:
//  - term prices from price.available_price_list (promotion prices; price.b2c_N may hold the old price)
//  - down-payment prices from downpayment_prices (dp_source = 'api')
// Everything else (cars, events, presence) stays untouched. Files are read in parallel, so a slow
// network share (NAS) is latency- rather than throughput-bound. Unreadable files are skipped; their
// observations keep the reconstructed down-payment price (dp_source = 'derived').
//   node --no-warnings scripts/reparse-prices.ts [--nas] [--concurrency 16] [--since 2026-01-01]
// Afterwards rebuild the timeline: node --no-warnings scripts/ingest.ts --full --quiet
import fs from "node:fs";
import path from "node:path";
const { openDb } = await import("../lib/db.ts");
const { toObsRow } = await import("../lib/ingest/record.ts");

const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const NAS = "/Volumes/08_Backups/FinnData/Finn_Data";
const useNas = argv.includes("--nas");
const conc = Number(arg("--concurrency") ?? 16);
const since = arg("--since") ?? "0000";

const db = openDb();
const snaps = new Map((db.prepare("SELECT id, ts FROM snapshots").all() as { id: number; ts: string }[]).map((s) => [s.ts, s.id]));
const files = db.prepare("SELECT path, snapshot_ts FROM files WHERE status = 'ok' AND snapshot_ts >= ? ORDER BY snapshot_ts").all(since) as { path: string; snapshot_ts: string }[];

function resolve(p: string): string | null {
  if (fs.existsSync(p)) return p;
  if (!useNas) return null;
  const base = path.basename(p);
  const day = /_(\d{8})_\d{6}\.json$/.exec(base)?.[1];
  for (const c of [day ? path.join(NAS, day, base) : null, path.join(NAS, base)]) if (c && fs.existsSync(c)) return c;
  return null;
}

const COLS = ["min_b2c", "min_b2b", "b2c_6", "b2c_12", "b2c_18", "b2c_24", "b2b_6", "b2b_12", "b2b_18", "b2b_24",
  "prices_json", "dp_amount", "dp_discount", "dp_min_b2c", "dp_min_b2b", "dp_prices_json", "dp_source"] as const;
const upd = db.prepare(`UPDATE obs SET ${COLS.map((c) => `${c} = ?`).join(", ")} WHERE snapshot_id = ? AND car_id = ?`);

let done = 0, missing = 0, errors = 0, rows = 0, api = 0, priceFixed = 0;
const t0 = Date.now();
const log = () => {
  const el = (Date.now() - t0) / 1000;
  const rate = done / Math.max(1, el);
  console.log(`${done}/${files.length} files · ${rows} obs updated · api ${api} · promo prices fixed ${priceFixed} · missing ${missing} · err ${errors} · ${rate.toFixed(1)} f/s · ETA ${((files.length - done) / Math.max(rate, 0.01) / 60).toFixed(0)} min`);
};

const getOld = db.prepare("SELECT min_b2c FROM obs WHERE snapshot_id = ? AND car_id = ?");
function apply(f: { path: string; snapshot_ts: string }, buf: Buffer) {
  const sid = snaps.get(f.snapshot_ts);
  if (!sid) return;
  const data = JSON.parse(buf.toString("utf8"));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw API records
  const results: any[] = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
  const day = f.snapshot_ts.slice(0, 10);
  db.exec("BEGIN");
  try {
    for (const r of results) {
      if (!r || typeof r !== "object" || r.id == null) continue;
      const o = toObsRow(r, day) as Record<string, unknown>;
      const old = getOld.get(sid, o.car_id as string) as { min_b2c: number | null } | undefined;
      if (!old) continue;
      if (old.min_b2c !== o.min_b2c) priceFixed++;
      const res = upd.run(...COLS.map((c) => (o[c] ?? null) as never), sid, o.car_id as string);
      rows += Number(res.changes);
      if (o.dp_source === "api") api++;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// worker pool: reads in parallel, applies sequentially (single sqlite connection)
let next = 0;
async function worker() {
  while (next < files.length) {
    const f = files[next++];
    const p = resolve(f.path);
    if (!p) { missing++; done++; continue; }
    try {
      apply(f, await fs.promises.readFile(p));
    } catch {
      errors++;
    }
    if (++done % 500 === 0) log();
  }
}
console.log(`${files.length} files (${useNas ? "local + NAS" : "local only"}), concurrency ${conc}`);
await Promise.all(Array.from({ length: conc }, worker));
log();
db.close();
