// Folder watcher + ingest trigger for the Next.js server process.
// Runs the importer as a child process (`node scripts/ingest.ts --quiet`) so the server stays
// responsive; output is appended to db/ingest.log. Started from instrumentation.ts.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DB_PATH, PROJECT_ROOT, db, getMeta } from "./db";

const FILE_RE = /^cars_.*\.json$/;
const DEBOUNCE_MS = 15_000;
const FALLBACK_MS = 10 * 60_000;
const LOG_PATH = path.join(path.dirname(DB_PATH), "ingest.log");
const LOCK_PATH = path.join(path.dirname(DB_PATH), "ingest.lock");

type WatcherState = {
  active: boolean;
  running: boolean;
  rerun: boolean;
  pid: number | null;
  lastTrigger: string | null;
  lastReason: string | null;
  lastExit: { code: number | null; at: string } | null;
  fsWatcher: fs.FSWatcher | null;
  extraWatchers?: fs.FSWatcher[];
  debounce: NodeJS.Timeout | null;
  interval: NodeJS.Timeout | null;
};

const g = globalThis as unknown as { __finnWatcher?: WatcherState };
function st(): WatcherState {
  g.__finnWatcher ??= {
    active: false, running: false, rerun: false, pid: null, lastTrigger: null, lastReason: null,
    lastExit: null, fsWatcher: null, debounce: null, interval: null,
  };
  return g.__finnWatcher;
}

function log(line: string) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${line}\n`);
  } catch {
    /* ignore */
  }
}

/** Another importer (e.g. a CLI run) holds a live lock. */
function externalRunActive(): boolean {
  try {
    const j = JSON.parse(fs.readFileSync(LOCK_PATH, "utf8")) as { pid: number };
    process.kill(j.pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/** Start an ingest run in a child process; if one is running, schedule a rerun. */
export function triggerIngest(reason: string): { started: boolean } {
  const s = st();
  s.lastTrigger = new Date().toISOString();
  s.lastReason = reason;
  if (s.running || externalRunActive()) {
    s.rerun = true;
    return { started: false };
  }
  let fd: number | "ignore" = "ignore";
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fd = fs.openSync(LOG_PATH, "a");
  } catch {
    fd = "ignore";
  }
  log(`start ingest (${reason})`);
  const child = spawn(process.execPath, ["--no-warnings", path.join("scripts", "ingest.ts"), "--quiet"], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, FINN_ROOT: PROJECT_ROOT, NODE_OPTIONS: "" },
    stdio: ["ignore", fd, fd],
    detached: false,
  });
  if (typeof fd === "number") fs.closeSync(fd);
  s.running = true;
  s.pid = child.pid ?? null;
  const done = (code: number | null) => {
    if (!s.running) return;
    s.running = false;
    s.pid = null;
    s.lastExit = { code, at: new Date().toISOString() };
    log(`ingest exited with code ${code}`);
    if (s.rerun) {
      s.rerun = false;
      setTimeout(() => triggerIngest("rerun"), 1000);
    }
  };
  child.on("exit", (code) => done(code));
  child.on("error", (err) => {
    log(`ingest spawn error: ${err.message}`);
    done(-1);
  });
  return { started: true };
}

/** Start the folder watcher (idempotent). */
export function startWatcher(): void {
  const s = st();
  if (s.active) return;
  if (process.env.FINN_WATCH === "0") return;
  s.active = true;
  const home = process.env.FINN_WATCH_DIR ?? os.homedir();
  const dirs = process.env.FINN_WATCH_DIR ? [home] : [home, path.join(home, "Finn_Data")];
  const onChange = (_evt: string, filename: string | Buffer | null) => {
    const name = filename ? String(filename) : "";
    if (!FILE_RE.test(name)) return;
    if (s.debounce) clearTimeout(s.debounce);
    s.debounce = setTimeout(() => {
      s.debounce = null;
      triggerIngest(`fs:${name}`);
    }, DEBOUNCE_MS);
    s.debounce.unref?.();
  };
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const w = fs.watch(dir, { persistent: false }, onChange);
      w.on("error", (e) => log(`fs.watch error (${dir}): ${e.message}`));
      (s.extraWatchers ??= []).push(w);
      s.fsWatcher ??= w;
    } catch (e) {
      log(`fs.watch failed (${dir}): ${(e as Error).message}`);
    }
  }
  s.interval = setInterval(() => triggerIngest("interval"), FALLBACK_MS);
  s.interval.unref?.();
  setTimeout(() => triggerIngest("startup"), 3000).unref?.();
  log(`watcher started on ${dirs.join(", ")}`);
}

export function stopWatcher(): void {
  const s = st();
  for (const w of s.extraWatchers ?? []) w.close();
  s.extraWatchers = [];
  if (s.interval) clearInterval(s.interval);
  if (s.debounce) clearTimeout(s.debounce);
  s.fsWatcher = null;
  s.interval = null;
  s.debounce = null;
  s.active = false;
}

export type IngestStatusView = {
  state: "idle" | "running";
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  phase?: string;
  progress: { done: number; total: number };
  last_result: {
    files_new: number; files_duplicate: number; files_error: number; snapshots_touched: number;
    events_new: number; alert_hits_new: number; duration_s: number;
  } | null;
  error: string | null;
  watcher_active: boolean;
  watcher: {
    active: boolean; child_running: boolean; rerun_pending: boolean;
    last_trigger: string | null; last_reason: string | null;
    last_exit: { code: number | null; at: string } | null;
  };
  log_path: string;
};

/** Parsed meta 'ingest_status' plus watcher state. */
export function getIngestStatus(): IngestStatusView {
  const s = st();
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(getMeta("ingest_status", db()) ?? "{}");
  } catch {
    raw = {};
  }
  let rawRunning = raw.state === "running";
  if (rawRunning && typeof raw.pid === "number") {
    try {
      process.kill(raw.pid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") rawRunning = false; // stale (crashed run)
    }
  }
  const running = rawRunning || s.running;
  return {
    state: running ? "running" : "idle",
    pid: (raw.pid as number) ?? s.pid ?? null,
    started_at: (raw.started_at as string) ?? null,
    finished_at: (raw.finished_at as string) ?? null,
    phase: raw.phase as string | undefined,
    progress: (raw.progress as { done: number; total: number }) ?? { done: 0, total: 0 },
    last_result: (raw.last_result as IngestStatusView["last_result"]) ?? null,
    error: (raw.error as string) ?? null,
    watcher_active: s.active,
    watcher: {
      active: s.active, child_running: s.running, rerun_pending: s.rerun,
      last_trigger: s.lastTrigger, last_reason: s.lastReason, last_exit: s.lastExit,
    },
    log_path: LOG_PATH,
  };
}
