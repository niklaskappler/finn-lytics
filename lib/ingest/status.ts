// Ingest status (meta 'ingest_status') and run lock (db/ingest.lock). Strip-types compatible.
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { DB_PATH, getMeta, setMeta } from "../db.ts";

export type IngestResult = {
  files_new: number;
  files_duplicate: number;
  files_error: number;
  snapshots_touched: number;
  events_new: number;
  alert_hits_new: number;
  duration_s: number;
};

export type IngestStatus = {
  state: "idle" | "running";
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  phase?: string;
  progress: { done: number; total: number };
  last_result: IngestResult | null;
  error: string | null;
};

export const LOCK_PATH = path.join(path.dirname(DB_PATH), "ingest.lock");
const STALE_MS = 6 * 3600_000;

export function nowIso(): string {
  return new Date().toISOString();
}

export function readStatus(conn: DatabaseSync): IngestStatus {
  const raw = getMeta("ingest_status", conn);
  const empty: IngestStatus = {
    state: "idle", pid: null, started_at: null, finished_at: null,
    progress: { done: 0, total: 0 }, last_result: null, error: null,
  };
  if (!raw) return empty;
  try {
    return { ...empty, ...JSON.parse(raw) };
  } catch {
    return empty;
  }
}

export function writeStatus(conn: DatabaseSync, patch: Partial<IngestStatus>) {
  const cur = readStatus(conn);
  setMeta("ingest_status", JSON.stringify({ ...cur, ...patch }), conn);
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Info about the current lock holder, or null when no live lock exists. */
export function lockHolder(): { pid: number; started_at: string } | null {
  try {
    const j = JSON.parse(fs.readFileSync(LOCK_PATH, "utf8"));
    const age = Date.now() - Date.parse(j.started_at);
    if (typeof j.pid === "number" && pidAlive(j.pid) && !(age > STALE_MS)) return j;
  } catch {
    /* no lock */
  }
  return null;
}

/** Acquire the lock atomically; returns false if another live run holds it. */
export function acquireLock(): boolean {
  fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true });
  const body = JSON.stringify({ pid: process.pid, started_at: nowIso() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(LOCK_PATH, body, { flag: "wx" });
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (lockHolder()) return false;
      // stale lock -> remove and retry once
      try {
        fs.unlinkSync(LOCK_PATH);
      } catch {
        /* ignore */
      }
    }
  }
  return false;
}

export function releaseLock() {
  try {
    const j = JSON.parse(fs.readFileSync(LOCK_PATH, "utf8"));
    if (j.pid === process.pid) fs.unlinkSync(LOCK_PATH);
  } catch {
    /* ignore */
  }
}
