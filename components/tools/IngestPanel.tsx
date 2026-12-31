"use client";
// Ingest status card for /data: polls GET /api/ingest every 5 s while a run is active,
// "Import now" triggers POST /api/ingest. Refreshes the server page when a run finishes.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/client";
import { INTL } from "@/lib/i18n/config";
import type { IngestStatus } from "./lib/ingest";
import { tOr } from "./lib/i18n";

export default function IngestPanel({ initial }: { initial: IngestStatus }) {
  const router = useRouter();
  const [st, setSt] = useState<IngestStatus>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const prevState = useRef(initial.state);
  const { t, fmt, locale } = useI18n();
  const n = (v: unknown) => fmt.num(v);
  const fmtTime = (iso: string | null) => {
    if (!iso) return "–";
    const d = new Date(iso.includes("T") || iso.endsWith("Z") ? iso : iso.replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(INTL[locale], { dateStyle: "short", timeStyle: "medium" });
  };

  const poll = useCallback(async () => {
    try {
      const r = await fetch("/api/ingest", { cache: "no-store" });
      const j = (await r.json()) as IngestStatus;
      setSt(j);
      if (prevState.current === "running" && j.state !== "running") router.refresh();
      prevState.current = j.state;
    } catch {
      /* keep last state */
    }
  }, [router]);

  useEffect(() => {
    if (st.state !== "running") return;
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [st.state, poll]);

  async function importNow() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/ingest", { method: "POST" });
      const j = (await r.json()) as { started: boolean; error?: string; status?: IngestStatus };
      setMsg(j.started ? t("tools.ingest.msg.started") : j.error ? t("tools.ingest.msg.notStarted", { error: j.error }) : t("tools.ingest.msg.queued"));
      if (j.status) setSt(j.status.state === "idle" && j.started ? { ...j.status, state: "running" } : j.status);
      setTimeout(poll, 1000);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  const running = st.state === "running";
  const p = st.progress;
  const pct = p && p.total > 0 ? Math.min(100, (p.done / p.total) * 100) : null;
  const lr = st.last_result;

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{t("tools.ingest.title")}</h2>
          <p className="text-xs text-muted">{t("tools.ingest.subtitle")}{running ? t("tools.ingest.autoRefresh") : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={poll} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-background">{t("tools.ingest.refresh")}</button>
          <button onClick={importNow} disabled={busy || running} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
            {running ? t("tools.ingest.importRunning") : busy ? t("tools.ingest.starting") : t("tools.ingest.importNow")}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
        <Field label={t("tools.ingest.state")}>
          <span className={`inline-flex items-center gap-1.5 ${running ? "text-accent" : ""}`}>
            <span className={`inline-block h-2 w-2 rounded-full ${running ? "animate-pulse bg-accent" : st.error ? "bg-up" : "bg-down"}`} />
            {tOr(t, `tools.ingest.state.${st.state}`, st.state)}{st.phase ? ` · ${tOr(t, `tools.ingest.phase.${st.phase}`, st.phase)}` : ""}
          </span>
        </Field>
        <Field label={t("tools.ingest.watcher")}>
          {st.watcher_active == null ? <span className="text-muted">{t("tools.ingest.watcher.unknown")}</span> : st.watcher_active ? <span className="text-down">{t("tools.ingest.watcher.active")}</span> : <span className="text-muted">{t("tools.ingest.watcher.inactive")}</span>}
        </Field>
        <Field label={t("tools.ingest.lastTrigger")}>{st.last_trigger ? `${fmtTime(st.last_trigger)}${st.last_reason ? ` (${st.last_reason})` : ""}${st.rerun_pending ? t("tools.ingest.rerunQueued") : ""}` : "–"}</Field>
        <Field label={t("tools.ingest.started")}>{fmtTime(st.started_at)}</Field>
        <Field label={t("tools.ingest.finished")}>{running ? "–" : fmtTime(st.finished_at)}</Field>
      </div>
      {running && (
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-xs text-muted">
            <span>{t("tools.ingest.progress")}{st.pid ? ` (pid ${st.pid})` : ""}</span>
            <span className="tabular">{p ? `${n(p.done)} / ${n(p.total)}` : ""}{pct != null ? ` · ${fmt.pct(pct, false)}` : ""}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-background">
            <div className={`h-full bg-accent transition-all ${pct == null ? "w-1/3 animate-pulse" : ""}`} style={pct != null ? { width: `${pct}%` } : undefined} />
          </div>
        </div>
      )}
      {st.error && <div className="mt-3 rounded-md bg-up/10 px-3 py-2 text-xs text-up">{t("tools.ingest.error", { error: st.error })}</div>}
      {msg && <div className="mt-3 text-xs text-muted">{msg}</div>}
      <div className="mt-4 border-t border-border pt-3">
        <div className="mb-2 text-xs font-medium text-muted">{t("tools.ingest.lastRun")}</div>
        {lr ? (
          <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-7">
            <Field label={t("tools.ingest.newFiles")}>{n(lr.files_new)}</Field>
            <Field label={t("tools.ingest.duplicates")}>{n(lr.files_duplicate)}</Field>
            <Field label={t("tools.ingest.errors")}><span className={lr.files_error ? "text-up" : ""}>{n(lr.files_error)}</span></Field>
            <Field label={t("tools.ingest.snapshots")}>{n(lr.snapshots_touched)}</Field>
            <Field label={t("tools.ingest.newEvents")}>{n(lr.events_new)}</Field>
            <Field label={t("tools.ingest.alertHits")}>{n(lr.alert_hits_new)}</Field>
            <Field label={t("tools.ingest.duration")}>{lr.duration_s == null ? "–" : `${n(lr.duration_s)} s`}</Field>
          </div>
        ) : (
          <div className="text-sm text-muted">{t("tools.ingest.noRun")}</div>
        )}
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="tabular">{children}</div>
    </div>
  );
}
