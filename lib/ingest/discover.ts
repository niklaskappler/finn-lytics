// Discover raw FINN JSON files (read-only). Strip-types compatible.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type RawFile = {
  path: string;
  name: string;
  actor: string | null;
  offset: number | null;
  fileTs: string; // 'YYYYMMDD_HHMMSS'
  snapshotTs: string; // 'YYYY-MM-DD HH:00'
  size: number;
  mtime: number; // ms
};

export type ParsedName = {
  actor: string | null;
  offset: number | null;
  fileTs: string;
  snapshotTs: string;
};

const TS_RE = /_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.json$/;

/**
 * Parse a raw file name. Supported:
 *   cars_{actor}_{YYYYMMDD_HHMMSS}.json
 *   finn_cars_[{actor}_]offset{N}_{ts}.json
 *   finn_cars_{ts}.json
 * Returns null for names without a timestamp (e.g. cars_finn-b2b-portal.json).
 */
export function parseFileName(name: string): ParsedName | null {
  const m = TS_RE.exec(name);
  if (!m) return null;
  let prefix = name.slice(0, m.index); // e.g. 'finn_cars_ops_b2c_customerportal_offset9'
  if (prefix.startsWith("finn_cars")) prefix = prefix.slice("finn_cars".length);
  else if (prefix.startsWith("cars")) prefix = prefix.slice("cars".length);
  else return null;
  if (prefix !== "" && !prefix.startsWith("_")) return null;
  prefix = prefix.replace(/^_/, "");
  let offset: number | null = null;
  const om = /(?:^|_)offset(\d+)$/.exec(prefix);
  if (om) {
    offset = Number(om[1]);
    prefix = prefix.slice(0, om.index);
  }
  const actor = prefix === "" ? null : prefix;
  const [, y, mo, d, h, mi, s] = m;
  return {
    actor,
    offset,
    fileTs: `${y}${mo}${d}_${h}${mi}${s}`,
    snapshotTs: `${y}-${mo}-${d} ${h}:00`,
  };
}

function consider(
  dir: string,
  name: string,
  out: RawFile[],
  minAgeMs: number,
  now: number,
) {
  if (!name.endsWith(".json")) return;
  if (!(name.startsWith("cars_") || name.startsWith("finn_cars"))) return;
  const parsed = parseFileName(name);
  if (!parsed) return;
  const p = path.join(dir, name);
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    return;
  }
  if (!st.isFile()) return;
  if (now - st.mtimeMs < minAgeMs) return; // still being written
  out.push({ path: p, name, ...parsed, size: st.size, mtime: st.mtimeMs });
}

function scanFlat(dir: string, out: RawFile[], minAgeMs: number, now: number, prefix?: string) {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (prefix && !n.startsWith(prefix)) continue;
    consider(dir, n, out, minAgeMs, now);
  }
}

function scanRecursive(dir: string, out: RawFile[], minAgeMs: number, now: number) {
  let ents: fs.Dirent[];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    if (e.isDirectory()) scanRecursive(path.join(dir, e.name), out, minAgeMs, now);
    else if (e.isFile()) consider(dir, e.name, out, minAgeMs, now);
  }
}

export type DiscoverOptions = {
  projectRoot: string;
  homeDir?: string;
  onlyHome?: boolean;
  /** Extra folders scanned recursively (e.g. a backup drive); missing folders are skipped. */
  extraDirs?: string[];
  minAgeMs?: number;
};

/** All raw files, sorted chronologically (snapshot hour, file ts, path). */
export function discoverFiles(opts: DiscoverOptions): RawFile[] {
  const home = opts.homeDir ?? process.env.FINN_WATCH_DIR ?? os.homedir();
  const minAge = opts.minAgeMs ?? 10_000;
  const now = Date.now();
  const out: RawFile[] = [];
  scanFlat(home, out, minAge, now, "cars_");
  // default archive folder next to the crawler output (files moved there are picked up too)
  if (!process.env.FINN_WATCH_DIR) scanFlat(path.join(home, "Finn_Data"), out, minAge, now, "cars_");
  if (!opts.onlyHome) {
    scanRecursive(path.join(opts.projectRoot, "data"), out, minAge, now);
    if (path.resolve(opts.projectRoot) !== path.resolve(home)) {
      scanFlat(opts.projectRoot, out, minAge, now);
    }
  }
  for (const d of opts.extraDirs ?? []) scanRecursive(path.resolve(d), out, minAge, now);
  // de-dup paths (in case project root == home etc.)
  const seen = new Set<string>();
  const uniq = out.filter((f) => (seen.has(f.path) ? false : (seen.add(f.path), true)));
  uniq.sort((a, b) =>
    a.snapshotTs < b.snapshotTs
      ? -1
      : a.snapshotTs > b.snapshotTs
        ? 1
        : a.fileTs < b.fileTs
          ? -1
          : a.fileTs > b.fileTs
            ? 1
            : a.path < b.path
              ? -1
              : 1,
  );
  return uniq;
}
