// Server-only: data health queries for /data.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { all, get, DB_PATH, PROJECT_ROOT } from "@/lib/db";

export type SourceRow = { source: string; actor: string; status: string; files: number; bytes: number; first_ts: string | null; last_ts: string | null };

/** Files grouped by source directory (data/YYYYMMDD dirs collapsed), actor and status. */
export function sourcesOverview(): SourceRow[] {
  const rows = all<{ dir: string; actor: string | null; status: string | null; files: number; bytes: number | null; first_ts: string | null; last_ts: string | null }>(
    // data/YYYYMMDD/ dirs are collapsed in SQL (cheap GLOB); rtrim-trick dirname only for the few other files
    `SELECT CASE WHEN path GLOB '*/data/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]/*'
                 THEN substr(path, 1, instr(path, '/data/') + 5) || 'YYYYMMDD/'
                 ELSE rtrim(path, replace(path, '/', '')) END AS dir,
            actor, status, COUNT(*) AS files, SUM(size) AS bytes,
            MIN(snapshot_ts) AS first_ts, MAX(snapshot_ts) AS last_ts
     FROM files GROUP BY dir, actor, status`,
  );
  const home = os.homedir();
  const root = PROJECT_ROOT.endsWith("/") ? PROJECT_ROOT : PROJECT_ROOT + "/";
  const map = new Map<string, SourceRow>();
  for (const r of rows) {
    let d = r.dir || "/";
    if (d.startsWith(root)) d = "./" + d.slice(root.length);
    else if (d.startsWith(home + "/")) d = "~/" + d.slice(home.length + 1);
    d = d.replace(/\/data\/\d{8}\/$/, "/data/YYYYMMDD/");
    const actor = r.actor ?? "–";
    const status = r.status ?? "–";
    const k = `${d}|${actor}|${status}`;
    const cur = map.get(k);
    if (!cur) map.set(k, { source: d, actor, status, files: r.files, bytes: r.bytes ?? 0, first_ts: r.first_ts, last_ts: r.last_ts });
    else {
      cur.files += r.files;
      cur.bytes += r.bytes ?? 0;
      if (r.first_ts && (!cur.first_ts || r.first_ts < cur.first_ts)) cur.first_ts = r.first_ts;
      if (r.last_ts && (!cur.last_ts || r.last_ts > cur.last_ts)) cur.last_ts = r.last_ts;
    }
  }
  return [...map.values()].sort((a, b) => a.source.localeCompare(b.source) || a.actor.localeCompare(b.actor) || a.status.localeCompare(b.status));
}

export function fileStatusTotals() {
  return all<{ status: string | null; files: number }>("SELECT status, COUNT(*) AS files FROM files GROUP BY status ORDER BY files DESC");
}

export function recentFileErrors(limit = 10) {
  return all<{ path: string; error: string | null; ingested_at: string | null }>(
    "SELECT path, error, ingested_at FROM files WHERE status = 'error' ORDER BY ingested_at DESC LIMIT ?",
    limit,
  );
}

export type SnapRow = { ts: string; day: string; coverage: number | null; complete: number; n_cars: number | null };
export function snapshotRows(): SnapRow[] {
  return all<SnapRow>("SELECT ts, day, coverage, complete, n_cars FROM snapshots ORDER BY ts");
}

export type DayCoverage = { day: string; snapshots: number; complete: number; avg_coverage: number | null; hours: (SnapRow | null)[] };

/** Every calendar day between first and last snapshot, with 24 hour slots. */
export function coverageByDay(snaps: SnapRow[]): DayCoverage[] {
  if (!snaps.length) return [];
  const byDay = new Map<string, SnapRow[]>();
  for (const s of snaps) {
    const a = byDay.get(s.day);
    if (a) a.push(s);
    else byDay.set(s.day, [s]);
  }
  const out: DayCoverage[] = [];
  const start = Date.parse(snaps[0].day + "T00:00:00Z");
  const end = Date.parse(snaps[snaps.length - 1].day + "T00:00:00Z");
  for (let t = start; t <= end; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const list = byDay.get(day) ?? [];
    const hours: (SnapRow | null)[] = Array(24).fill(null);
    for (const s of list) {
      const h = Number(s.ts.slice(11, 13));
      if (h >= 0 && h < 24) hours[h] = s;
    }
    const covs = list.map((s) => s.coverage).filter((c): c is number => c != null);
    out.push({
      day,
      snapshots: list.length,
      complete: list.reduce((n, s) => n + (s.complete ? 1 : 0), 0),
      avg_coverage: covs.length ? covs.reduce((a, b) => a + b, 0) / covs.length : null,
      hours,
    });
  }
  return out;
}

export type Gap = { from: string; to: string; hours: number };
/** Periods > minHours between consecutive snapshots ('YYYY-MM-DD HH:00', naive local time). */
export function snapshotGaps(snaps: SnapRow[], minHours = 3): Gap[] {
  const gaps: Gap[] = [];
  const t = (ts: string) => Date.parse(ts.replace(" ", "T") + ":00Z");
  for (let i = 1; i < snaps.length; i++) {
    const h = (t(snaps[i].ts) - t(snaps[i - 1].ts)) / 3600000;
    if (h > minHours) gaps.push({ from: snaps[i - 1].ts, to: snaps[i].ts, hours: Math.round(h) });
  }
  return gaps.sort((a, b) => b.from.localeCompare(a.from));
}

export function tableCounts() {
  const tables = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return tables.map((t) => ({ table: t.name, rows: get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${t.name.replace(/"/g, '""')}"`)?.n ?? 0 }));
}

export function dbFileSizes() {
  const size = (p: string) => {
    try { return fs.statSync(p).size; } catch { return 0; }
  };
  return { db: size(DB_PATH), wal: size(DB_PATH + "-wal"), path: DB_PATH };
}

export const INGEST_LOG = path.join(path.dirname(DB_PATH), "ingest.log");

/** Last n lines of db/ingest.log (reads at most the last 256 KB). */
export function tailIngestLog(n = 50): string[] | null {
  let fd: number | null = null;
  try {
    const st = fs.statSync(INGEST_LOG);
    const len = Math.min(st.size, 256 * 1024);
    const buf = Buffer.alloc(len);
    fd = fs.openSync(INGEST_LOG, "r");
    fs.readSync(fd, buf, 0, len, st.size - len);
    const lines = buf.toString("utf8").split("\n");
    if (st.size > len) lines.shift(); // partial first line
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    return lines.slice(-n);
  } catch {
    return null;
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

export function latestSnapshot() {
  return get<{ ts: string; coverage: number | null; complete: number; n_cars: number | null }>(
    "SELECT ts, coverage, complete, n_cars FROM snapshots ORDER BY ts DESC LIMIT 1",
  );
}
