// Server-only adapter around Agent A's watcher (lib/watcher.ts): normalizes the status shape for the UI.
import { triggerIngest, getIngestStatus } from "@/lib/watcher";

export type IngestResult = {
  files_new?: number; files_duplicate?: number; files_error?: number;
  snapshots_touched?: number; events_new?: number; alert_hits_new?: number; duration_s?: number;
};
export type IngestStatus = {
  state: "idle" | "running" | string;
  phase: string | null;
  pid: number | null;
  started_at: string | null;
  finished_at: string | null;
  progress: { done: number; total: number } | null;
  last_result: IngestResult | null;
  error: string | null;
  watcher_active: boolean | null;
  rerun_pending: boolean;
  last_trigger: string | null;
  last_reason: string | null;
};

export function readIngestStatus(): IngestStatus {
  let s: Record<string, unknown> = {};
  try {
    const r = getIngestStatus() as unknown;
    if (r && typeof r === "object") s = r as Record<string, unknown>;
  } catch (e) {
    return { state: "unknown", phase: null, pid: null, started_at: null, finished_at: null, progress: null, last_result: null, error: e instanceof Error ? e.message : String(e), watcher_active: null, rerun_pending: false, last_trigger: null, last_reason: null };
  }
  const w = s.watcher as Record<string, unknown> | boolean | undefined;
  const watcher_active =
    typeof s.watcherActive === "boolean" ? s.watcherActive
    : typeof s.watcher_active === "boolean" ? s.watcher_active
    : typeof s.watching === "boolean" ? s.watching
    : typeof w === "boolean" ? w
    : w && typeof w === "object" && typeof w.active === "boolean" ? (w.active as boolean)
    : null;
  const p = s.progress as { done?: unknown; total?: unknown } | null | undefined;
  return {
    state: typeof s.state === "string" ? s.state : "idle",
    phase: typeof s.phase === "string" ? s.phase : null,
    pid: typeof s.pid === "number" ? s.pid : null,
    started_at: typeof s.started_at === "string" ? s.started_at : null,
    finished_at: typeof s.finished_at === "string" ? s.finished_at : null,
    progress: p && typeof p === "object" ? { done: Number(p.done) || 0, total: Number(p.total) || 0 } : null,
    last_result: s.last_result && typeof s.last_result === "object" ? (s.last_result as IngestResult) : null,
    error: typeof s.error === "string" && s.error ? s.error : null,
    watcher_active,
    rerun_pending: !!(w && typeof w === "object" && w.rerun_pending),
    last_trigger: w && typeof w === "object" && typeof w.last_trigger === "string" ? w.last_trigger : null,
    last_reason: w && typeof w === "object" && typeof w.last_reason === "string" ? w.last_reason : null,
  };
}

export function startIngest(reason: string): { started: boolean; error?: string } {
  try {
    return triggerIngest(reason);
  } catch (e) {
    return { started: false, error: e instanceof Error ? e.message : String(e) };
  }
}
