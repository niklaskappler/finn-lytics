// finn-lytics importer CLI.
//   node scripts/ingest.ts [--full] [--only-home] [--quiet] [--no-timeline]
// --full        rebuild the timeline (events/daily) from scratch (does not re-import files)
// --only-home   only scan ~/cars_*.json (skip ./data and project root)
// --quiet       no progress output
import path from "node:path";
import { fileURLToPath } from "node:url";

// make the DB path independent of the caller's cwd
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.FINN_ROOT ??= ROOT;

const { openDb, getMeta, setMeta } = await import("../lib/db.ts");
const { discoverFiles } = await import("../lib/ingest/discover.ts");
const { importFiles, fmtDur } = await import("../lib/ingest/importFiles.ts");
const { runTimeline } = await import("../lib/ingest/timeline.ts");
const { assignFallbackConfigs } = await import("../lib/ingest/configGroups.ts");
const { runAlerts, sendPendingPush } = await import("../lib/ingest/alerts.ts");
const { acquireLock, releaseLock, lockHolder, writeStatus, nowIso } = await import("../lib/ingest/status.ts");

const args = new Set(process.argv.slice(2));
const full = args.has("--full");
const onlyHome = args.has("--only-home");
// --source <dir> (repeatable) and FINN_EXTRA_SOURCES (":"-separated): extra folders, scanned recursively
const argList = process.argv.slice(2);
const extraDirs = [
  ...argList.flatMap((a, i) => (a === "--source" && argList[i + 1] ? [argList[i + 1]] : [])),
  ...(process.env.FINN_EXTRA_SOURCES ?? "").split(":").filter(Boolean),
];
const quiet = args.has("--quiet");
const noTimeline = args.has("--no-timeline");
const log = (...a: unknown[]) => {
  if (!quiet) console.log(...a);
};
const stamp = () => new Date().toISOString();

if (!acquireLock()) {
  const h = lockHolder();
  console.log(`[${stamp()}] ingest already running (pid ${h?.pid ?? "?"}), exiting`);
  process.exit(0);
}

const db = openDb();
const t0 = Date.now();
let exitCode = 0;
const release = () => releaseLock();
process.on("exit", release);
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    try {
      writeStatus(db, { state: "idle", finished_at: nowIso(), error: `aborted by ${sig}` });
    } catch {
      /* ignore */
    }
    release();
    process.exit(130);
  });
}

try {
  writeStatus(db, {
    state: "running", pid: process.pid, started_at: nowIso(), finished_at: null,
    phase: "discover", progress: { done: 0, total: 0 }, error: null,
  });
  const files = discoverFiles({ projectRoot: ROOT, onlyHome, extraDirs });
  log(`[${stamp()}] discovered ${files.length} raw files${onlyHome ? " (home only)" : ""}${extraDirs.length ? ` (extra: ${extraDirs.join(", ")})` : ""}`);
  writeStatus(db, { phase: "import", progress: { done: 0, total: files.length } });

  let lastWrite = 0;
  const st = importFiles(db, files, {
    quiet,
    onProgress: (done, total) => {
      const now = Date.now();
      if (now - lastWrite < 3000 && done < total) return;
      lastWrite = now;
      writeStatus(db, { progress: { done, total } });
    },
  });
  if (st.files_new) assignFallbackConfigs(db);
  log(
    `[${stamp()}] import: ${st.files_new} new, ${st.files_duplicate} duplicate, ${st.files_error} error, ` +
      `${st.files_unchanged} unchanged, ${st.snapshots_touched} snapshots touched, ${(st.bytes / 1e6).toFixed(0)} MB`,
  );

  // remember the oldest touched snapshot until a timeline pass succeeded (crash safety)
  if (st.min_touched_ts) {
    const prev = getMeta("timeline_pending_from", db);
    if (!prev || st.min_touched_ts < prev) setMeta("timeline_pending_from", st.min_touched_ts, db);
  }

  let eventsNew = 0;
  let hitsNew = 0;
  if (!noTimeline) {
    writeStatus(db, { phase: "timeline" });
    const tl = runTimeline(db, { full, minTouchedTs: st.min_touched_ts, quiet });
    eventsNew = tl.events_new;
    log(`[${stamp()}] timeline (${tl.mode}${tl.from_day ? " from " + tl.from_day : ""}): ${tl.events_new} events, ${tl.daily_rows} daily rows`);
    writeStatus(db, { phase: "alerts" });
    const al = runAlerts(db, { quiet });
    hitsNew = al.hits_new;
    log(`[${stamp()}] alerts: ${al.hits_new} new hits`);
    if (al.hits_new) await sendPendingPush(db, { quiet });
  }

  const duration = (Date.now() - t0) / 1000;
  writeStatus(db, {
    state: "idle", pid: null, finished_at: nowIso(), phase: "done",
    progress: { done: files.length, total: files.length },
    last_result: {
      files_new: st.files_new, files_duplicate: st.files_duplicate, files_error: st.files_error,
      snapshots_touched: st.snapshots_touched, events_new: eventsNew, alert_hits_new: hitsNew,
      duration_s: Math.round(duration * 10) / 10,
    },
    error: null,
  });
  log(`[${stamp()}] done in ${fmtDur(duration)}`);
  if (quiet && (st.files_new || st.files_error || eventsNew || hitsNew)) {
    console.log(
      `[${stamp()}] ingest: files new=${st.files_new} dup=${st.files_duplicate} err=${st.files_error} ` +
        `snapshots=${st.snapshots_touched} events=${eventsNew} hits=${hitsNew} (${duration.toFixed(1)}s)`,
    );
  }
} catch (e) {
  exitCode = 1;
  const msg = (e as Error)?.stack ?? String(e);
  console.error(`[${stamp()}] ingest failed: ${msg}`);
  try {
    writeStatus(db, { state: "idle", pid: null, finished_at: nowIso(), error: String((e as Error)?.message ?? e) });
  } catch {
    /* ignore */
  }
} finally {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  release();
}
process.exit(exitCode);
