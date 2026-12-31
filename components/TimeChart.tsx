"use client";
// Generic chart (recharts) used by every diagram in the app. One y-axis only (no dual axes).
// Colors: categorical slots var(--series-1..8) in fixed order; pass `slot` to pin an entity's color.
//
// Interaction (charts with more than 12 points; disable with `rangeControls={false}`):
//   mouse     drag = select a range (zooms in) · Shift+drag = pan · double-click = reset
//             Ctrl/⌘+wheel or pinch = zoom at cursor · horizontal swipe / Shift+wheel = pan
//             (plain wheel zooms too once the chart has focus, so page scrolling is never hijacked)
//   keyboard  (chart focused) ←/→ pan · Shift+←/→ pan by one point · +/− zoom · Home/End · Esc/0 reset
//   toolbar   range presets (Max/1Y/90D/30D/7D for date axes), CSV export of the visible range
//   legend    click a series to hide/show it; the y-axis rescales to what is visible
//   stats     when zoomed, a table summarises the visible range per series (start, end, change, min, max, avg/sum)
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ResponsiveContainer, ComposedChart, Line, Area, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ReferenceLine, ReferenceArea, Brush,
} from "recharts";
import { useI18n } from "@/lib/i18n/client";
import { useNoDataSpans } from "./ChartContext";
import type { Locale } from "@/lib/i18n/config";

export type ChartSeries = {
  key: string;
  label: string;
  slot?: number;             // 1..8 categorical slot (default: index+1)
  type?: "line" | "area" | "bar";
  dashed?: boolean;          // e.g. forecast
  step?: boolean;            // idealo-style stepped price line
  stack?: string;            // stack id for bars/areas
};
export type ChartBand = { low: string; high: string; slot?: number; label: string };
export type ValueFormat = "eur" | "eur2" | "num" | "pct";

const fmt = (f: ValueFormat | undefined, v: unknown, locale: Locale) => {
  if (v == null || v === "" || Number.isNaN(Number(v))) return "–";
  const n = Number(v);
  const tag = locale === "de" ? "de-DE" : "en-GB";
  if (f === "eur") return n.toLocaleString(tag, { maximumFractionDigits: 0 }) + " €";
  if (f === "eur2") return n.toLocaleString(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  if (f === "pct") return n.toLocaleString(tag, { maximumFractionDigits: 1 }) + " %";
  return n.toLocaleString(tag, { maximumFractionDigits: 1 });
};
const fmtX = (v: unknown, locale: Locale) => {
  const s = String(v ?? "");
  const [d, t] = s.split(" ");
  const p = d.split("-");
  if (p.length !== 3) return s;
  const sep = locale === "de" ? "." : "/";
  return `${p[2]}${sep}${p[1]}${sep}${p[0].slice(2)}${t ? " " + t.slice(0, 5) : ""}`;
};
const color = (slot: number) => `var(--series-${((slot - 1) % 8) + 1})`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const RANGES = [
  { id: "max", days: null },
  { id: "1y", days: 365 },
  { id: "90d", days: 90 },
  { id: "30d", days: 30 },
  { id: "7d", days: 7 },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];
type Win = [number, number];
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const dayMs = (v: unknown) => Date.parse(String(v).slice(0, 10));
const tsMs = (s: string) => (s.length > 10 ? Date.parse(`${s.slice(0, 10)}T${s.slice(11, 16)}:00Z`) : Date.parse(`${s.slice(0, 10)}T00:00:00Z`));
// plot area offsets inside the chart (margin.left + y-axis width, margin.right)
const PLOT_LEFT = 68;
const PLOT_RIGHT = 12;

type Stat = { key: string; label: string; slot: number; bar: boolean; first: number | null; last: number | null; min: number | null; max: number | null; avg: number | null; sum: number; n: number };

export default function TimeChart({
  data, x = "day", series, bands = [], height = 280, format = "num",
  referenceX, referenceLabel, yDomain, connectNulls = true, rangeControls, defaultRange = "max", seriesLegend = true,
}: {
  data: Record<string, unknown>[];
  x?: string;
  series: ChartSeries[];
  bands?: ChartBand[];
  height?: number;
  format?: ValueFormat;
  referenceX?: string;       // vertical marker, e.g. forecast start
  referenceLabel?: string;
  yDomain?: [number | "auto" | "dataMin", number | "auto" | "dataMax"];
  connectNulls?: boolean;    // false: null rows render as gaps (e.g. data gaps > 7 days)
  rangeControls?: boolean;   // default: on for charts with more than 12 points
  defaultRange?: RangeId;
  /** false = the series are labelled outside the chart (e.g. a selectable list); only gap kinds stay in the legend */
  seriesLegend?: boolean;
}) {
  const { locale, t } = useI18n();
  const n = data.length;
  const isDate = n > 0 && DATE_RE.test(String(data[0][x] ?? "")) && DATE_RE.test(String(data[n - 1][x] ?? ""));
  const spanDays = isDate ? (dayMs(data[n - 1][x]) - dayMs(data[0][x])) / 86400000 : 0;
  const tools = (rangeControls ?? true) && n > 12;
  const presets = tools && isDate && spanDays > 10;
  const full: Win = [0, Math.max(0, n - 1)];
  const minSpan = Math.min(3, Math.max(0, n - 1));

  const windowFor = (id: RangeId): Win => {
    const r = RANGES.find((q) => q.id === id);
    if (!r?.days || !isDate || !n) return [0, Math.max(0, n - 1)];
    const from = dayMs(data[n - 1][x]) - r.days * 86400000;
    const i = data.findIndex((row) => dayMs(row[x]) >= from);
    return [Math.max(0, Math.min(i, n - 1 - minSpan)), n - 1];
  };
  const [range, setRange] = useState<RangeId | "zoom">(defaultRange);
  const [winState, setWin] = useState<Win>(() => (presets ? windowFor(defaultRange) : full));
  let win = winState;
  const [brushKey, setBrushKey] = useState(0);
  const [drag, setDrag] = useState<{ a: string; b: string } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [panning, setPanning] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const winRef = useRef<Win>(win);
  const panRef = useRef<{ x0: number; win: Win } | null>(null);

  // data identity changed (e.g. new server data): reset window
  const sig = `${n}|${String(data[0]?.[x] ?? "")}|${String(data[n - 1]?.[x] ?? "")}`;
  const [lastSig, setLastSig] = useState(sig);
  if (sig !== lastSig) {
    setLastSig(sig);
    const w = presets && range !== "zoom" ? windowFor(range) : full;
    win = w; // use it in this render already – the old window may point past the new data
    setWin(w);
    setBrushKey((k) => k + 1);
  }
  // never index outside the data (data can shrink between renders, e.g. client-side navigation)
  const last = Math.max(0, n - 1);
  win = [clamp(win[0], 0, last), clamp(Math.max(win[0], win[1]), 0, last)];
  winRef.current = win;

  const applyWindow = useCallback((w: Win, r: RangeId | "zoom") => {
    const isFull = w[0] <= 0 && w[1] >= n - 1;
    winRef.current = w;
    setWin(w);
    setRange(isFull && r === "zoom" ? "max" : r);
    setBrushKey((k) => k + 1);
  }, [n]);

  /** zoom by factor (<1 = in) keeping the point at `anchor` (0..1 of the plot width) in place */
  const zoom = useCallback((factor: number, anchor = 0.5) => {
    const [a, b] = winRef.current;
    const span = b - a;
    const ns = clamp(Math.round(span * factor + (factor < 1 ? -0.5 : 0.5)), minSpan, n - 1);
    if (ns === span) return;
    const na = clamp(Math.round(a + anchor * span - anchor * ns), 0, n - 1 - ns);
    applyWindow([na, na + ns], "zoom");
  }, [n, minSpan, applyWindow]);
  const pan = useCallback((delta: number, from: Win = winRef.current) => {
    const [a, b] = from;
    const span = b - a;
    const na = clamp(Math.round(a + delta), 0, n - 1 - span);
    if (na === winRef.current[0] && na + span === winRef.current[1]) return;
    applyWindow([na, na + span], "zoom");
  }, [n, applyWindow]);

  // wheel: non-passive listener so zooming doesn't scroll the page
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !tools) return;
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      const plotW = Math.max(1, rect.width - PLOT_LEFT - PLOT_RIGHT);
      const [a, b] = winRef.current;
      const span = Math.max(1, b - a);
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (horizontal || e.shiftKey) {
        const d = horizontal ? e.deltaX : e.deltaY;
        e.preventDefault();
        pan((d / plotW) * span * 1.5 || Math.sign(d));
        return;
      }
      if (!(e.ctrlKey || e.metaKey || document.activeElement === el)) return;
      e.preventDefault();
      const anchor = clamp((e.clientX - rect.left - PLOT_LEFT) / plotW, 0, 1);
      const step = clamp(Math.abs(e.deltaY) / (e.deltaMode === 1 ? 3 : 100), 0.2, 3);
      zoom(e.deltaY > 0 ? 1 + 0.2 * step : 1 / (1 + 0.2 * step), anchor);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [tools, zoom, pan]);

  const indexOfLabel = useMemo(() => {
    const m = new Map<string, number>();
    data.forEach((row, i) => m.set(String(row[x]), i));
    return m;
  }, [data, x]);

  // Periods without data (no interpolation): runs of rows where every series is empty (insertGaps)
  // or jumps in the date axis larger than twice the typical step. Pairs of [last row with data, next row with data].
  const gaps = useMemo<Win[]>(() => {
    if (!isDate || n < 3) return [];
    const keys = series.map((s) => s.key);
    const has = (r: Record<string, unknown>) => keys.some((k) => r[k] != null && r[k] !== "");
    const ms = (i: number) => tsMs(String(data[i][x]));
    const idx: number[] = [];
    data.forEach((r, i) => { if (has(r)) idx.push(i); });
    if (idx.length < 2) return [];
    const steps = idx.slice(1).map((i, k) => ms(i) - ms(idx[k])).filter((d) => d > 0).sort((p, q) => p - q);
    const step = steps[Math.floor(steps.length / 2)] ?? 86400000;
    const hourly = String(data[0][x]).length > 10;
    const minDur = hourly ? 6 * 3600000 : 1.5 * 86400000;
    const out: Win[] = [];
    for (let k = 1; k < idx.length; k++) {
      const p = idx[k - 1], q = idx[k];
      const dt = ms(q) - ms(p);
      if ((q - p > 1 || dt > 2 * step) && dt >= minDur) out.push([p, q]);
    }
    return out;
  }, [isDate, n, series, data, x]);
  // Split every gap into "no data collected" (inside a global no-snapshot span) and "not listed"
  // (data was collected, this series' entity just wasn't in it). Rows inside a gap exist (insertGaps).
  const spans = useNoDataSpans();
  const hatchId = `hatch${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const gapBands = useMemo<{ p: number; q: number; kind: "nodata" | "absent" }[]>(() => {
    if (!gaps.length) return [];
    const hourly = String(data[0][x]).length > 10;
    const unit = hourly ? 3600000 : 86400000;
    const covered = (t0: number, t1: number) => {
      // share of [t0, t1) without any snapshot
      let c = 0;
      for (const [s0, s1] of spans) {
        if (s1 <= t0) continue;
        if (s0 >= t1) break;
        c += Math.min(s1, t1) - Math.max(s0, t0);
      }
      return c / Math.max(1, t1 - t0);
    };
    const kindAt = (t0: number, t1: number) => (covered(t0, t1) >= 0.5 ? "nodata" : "absent") as "nodata" | "absent";
    const out: { p: number; q: number; kind: "nodata" | "absent" }[] = [];
    for (const [p, q] of gaps) {
      if (q - p <= 1) {
        // date jump without filler rows: judge the interval between the two points
        out.push({ p, q, kind: kindAt(tsMs(String(data[p][x])) + unit, tsMs(String(data[q][x]))) });
        continue;
      }
      let runStart = p, runKind: "nodata" | "absent" | null = null;
      for (let i = p + 1; i < q; i++) {
        const t = tsMs(String(data[i][x]));
        const k = kindAt(t, t + unit);
        if (runKind === null) runKind = k;
        else if (k !== runKind) {
          out.push({ p: runStart, q: i, kind: runKind });
          runStart = i;
          runKind = k;
        }
      }
      if (runKind) out.push({ p: runStart, q, kind: runKind });
    }
    return out;
  }, [gaps, spans, data, x]);
  const gapKindAt = (xv: string) => {
    const i = data.findIndex((r) => String(r[x]) === xv);
    return gapBands.find((g) => i > g.p && i < g.q)?.kind ?? "nodata";
  };
  const [a, b] = win;
  const visibleGaps = gapBands
    .filter(({ p, q }) => q > a && p < b)
    .map(({ p, q, kind }) => ({ p: Math.max(p, a), q: Math.min(q, b), kind }))
    .filter(({ p, q }) => q > p);
  const zoomed = tools && (a > 0 || b < n - 1);
  // range summary only for a window the user chose (not for the preset the chart opened with)
  const userZoom = zoomed && range !== defaultRange;
  const stats = useMemo<Stat[]>(() => {
    if (!userZoom) return [];
    return series.filter((s) => !hidden.has(s.key)).map((s) => {
      let first: number | null = null, last: number | null = null, min: number | null = null, max: number | null = null, sum = 0, cnt = 0;
      for (let k = a; k <= b; k++) {
        const raw = data[k]?.[s.key];
        if (raw == null || raw === "") continue;
        const v = Number(raw);
        if (!Number.isFinite(v)) continue;
        if (first == null) first = v;
        last = v;
        min = min == null ? v : Math.min(min, v);
        max = max == null ? v : Math.max(max, v);
        sum += v;
        cnt++;
      }
      return { key: s.key, label: s.label, slot: s.slot ?? series.indexOf(s) + 1, bar: s.type === "bar", first, last, min, max, avg: cnt ? sum / cnt : null, sum, n: cnt };
    }).filter((s) => s.n > 0);
  }, [userZoom, series, hidden, data, a, b]);

  if (!n) return <div className="flex h-40 items-center justify-center text-sm text-muted">{t("common.noData")}</div>;
  // recharts range areas take [low, high] tuples
  const rows = bands.length
    ? data.map((r) => {
        const o: Record<string, unknown> = { ...r };
        for (const bd of bands) o[`__band_${bd.low}`] = r[bd.low] == null || r[bd.high] == null ? null : [r[bd.low], r[bd.high]];
        return o;
      })
    : data;
  const legendItems = [
    ...bands.map((bd) => ({ key: `__band_${bd.low}`, label: bd.label, slot: bd.slot ?? 1, band: true, dashed: false })),
    ...series.map((s, i) => ({ key: s.key, label: s.label, slot: s.slot ?? i + 1, band: s.type === "bar" || s.type === "area", dashed: !!s.dashed })),
  ];
  const showLegend = (seriesLegend && legendItems.length >= 2) || visibleGaps.length > 0;
  const toggle = (key: string) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(key)) next.delete(key);
      else if (legendItems.length - next.size > 1) next.add(key); // keep at least one visible
      return next;
    });
  const solo = (key: string) =>
    setHidden((h) => (h.size === legendItems.length - 1 && !h.has(key) ? new Set() : new Set(legendItems.map((l) => l.key).filter((k) => k !== key))));

  const label = (st: unknown) => {
    const v = (st as { activeLabel?: unknown } | null)?.activeLabel;
    return v == null ? null : String(v);
  };
  const finishDrag = () => {
    if (drag) {
      let i = indexOfLabel.get(drag.a) ?? -1;
      let j = indexOfLabel.get(drag.b) ?? -1;
      if (i > j) [i, j] = [j, i];
      if (i >= 0 && j - i >= Math.max(1, minSpan - 1)) applyWindow([i, j], "zoom");
    }
    setDrag(null);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!tools) return;
    const span = Math.max(1, b - a);
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") pan((k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : Math.max(1, Math.round(span * 0.1))));
    else if (k === "+" || k === "=" || k === "ArrowUp") zoom(0.8);
    else if (k === "-" || k === "_" || k === "ArrowDown") zoom(1.25);
    else if (k === "Home") pan(-n);
    else if (k === "End") pan(n);
    else if (k === "Escape" || k === "0") applyWindow(full, "max");
    else return;
    e.preventDefault();
  };
  const exportCsv = () => {
    const keys = series.filter((s) => !hidden.has(s.key));
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [[x, ...keys.map((s) => s.label)].map(esc).join(",")];
    for (let k = a; k <= b; k++) lines.push([data[k][x], ...keys.map((s) => data[k][s.key])].map(esc).join(","));
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `chart_${String(data[a][x]).slice(0, 10)}_${String(data[b][x]).slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const btn = (active: boolean) =>
    `rounded px-2 py-0.5 text-xs tabular ${active ? "bg-accent text-card" : "text-muted hover:bg-background hover:text-foreground"}`;
  const rangeText = `${isDate ? fmtX(data[a][x], locale) : String(data[a][x])} – ${isDate ? fmtX(data[b][x], locale) : String(data[b][x])}`;
  const rangeDays = isDate ? Math.round((dayMs(data[b][x]) - dayMs(data[a][x])) / 86400000) : 0;
  const deltaTxt = (s: Stat) => {
    if (s.first == null || s.last == null) return "–";
    const d = s.last - s.first;
    if (format === "pct") return `${d > 0 ? "+" : ""}${fmt("num", d, locale)} pp`;
    const pct = s.first !== 0 ? (d / Math.abs(s.first)) * 100 : null;
    return `${d > 0 ? "+" : ""}${fmt(format, d, locale)}${pct != null ? ` (${pct > 0 ? "+" : ""}${fmt("num", pct, locale)} %)` : ""}`;
  };

  return (
    <div style={{ width: "100%" }}>
      {(tools || showLegend) && (
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          {showLegend && (
            <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5" role="group" aria-label={t("chart.legend")}>
              {visibleGaps.some((g) => g.kind === "nodata") && (
                <span className="flex items-center gap-1.5 px-1.5 py-0.5 text-xs text-muted" title={t("chart.gapHint")}>
                  <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ background: "var(--muted)", opacity: 0.25 }} />
                  {t("chart.gap")}
                </span>
              )}
              {visibleGaps.some((g) => g.kind === "absent") && (
                <span className="flex items-center gap-1.5 px-1.5 py-0.5 text-xs text-muted" title={t("chart.absentHint")}>
                  <span className="inline-block h-2.5 w-3.5 rounded-sm border border-[var(--muted)]/40" style={{ background: "repeating-linear-gradient(135deg, color-mix(in srgb, var(--muted) 45%, transparent) 0 1.5px, transparent 1.5px 4px)" }} />
                  {t("chart.absent")}
                </span>
              )}
              {seriesLegend && legendItems.map((l) => {
                const off = hidden.has(l.key);
                return (
                  <button
                    key={l.key}
                    type="button"
                    aria-pressed={!off}
                    title={t("chart.legendHint")}
                    onClick={(e) => (e.altKey || e.metaKey ? solo(l.key) : toggle(l.key))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs hover:bg-background ${off ? "text-muted line-through opacity-60" : "text-foreground"}`}
                  >
                    {l.band
                      ? <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color(l.slot), opacity: off ? 0.3 : 1 }} />
                      : <span className="inline-block h-0.5 w-3.5" style={{ background: off ? "var(--muted)" : color(l.slot), borderTop: l.dashed ? "2px dashed var(--card)" : undefined }} />}
                    {l.label}
                  </button>
                );
              })}
            </div>
          )}
          {tools && (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
              {userZoom && (
                <>
                  <span className="mr-1 text-[11px] tabular text-muted">
                    {rangeText}{isDate ? ` · ${t("chart.days", { n: rangeDays })}` : ""}
                  </span>
                  <button type="button" className={btn(false)} onClick={() => applyWindow(full, "max")}>↺ {t("chart.resetZoom")}</button>
                </>
              )}
              <button type="button" className={btn(false)} onClick={() => zoom(0.7)} aria-label={t("chart.zoomIn")} title={t("chart.zoomIn")}>＋</button>
              <button type="button" className={btn(false)} onClick={() => zoom(1.4)} aria-label={t("chart.zoomOut")} title={t("chart.zoomOut")} disabled={!zoomed}>－</button>
              {presets && RANGES.filter((r) => r.days == null || r.days < spanDays + 1).map((r) => (
                <button key={r.id} type="button" className={btn(range === r.id)} onClick={() => applyWindow(windowFor(r.id), r.id)}>
                  {t(`chart.range.${r.id}`)}
                </button>
              ))}
              <button type="button" className={btn(false)} onClick={exportCsv} title={t("chart.csvHint")}>CSV</button>
              <span className="group relative inline-flex">
                <button type="button" className={btn(false)} aria-label={t("chart.help.title")}>?</button>
                <span role="tooltip" className="hidden absolute right-0 top-full z-30 w-80 pt-1.5 max-w-[calc(100vw-2rem)] group-focus-within:block group-hover:block">
                  <span className="block rounded-lg border border-border bg-card p-3 text-left text-xs leading-relaxed text-foreground shadow-lg">
                    <span className="mb-1 block font-semibold">{t("chart.help.title")}</span>
                    {(["drag", "wheel", "pan", "keys", "legend", "reset"] as const).map((k) => (
                      <span key={k} className="block text-muted">• {t(`chart.help.${k}`)}</span>
                    ))}
                  </span>
                </span>
              </span>
            </div>
          )}
        </div>
      )}
      <div
        ref={wrapRef}
        tabIndex={tools ? 0 : undefined}
        role={tools ? "group" : undefined}
        aria-label={tools ? `${t("chart.aria")} ${rangeText}` : undefined}
        onKeyDown={onKey}
        onDoubleClick={tools ? () => applyWindow(full, "max") : undefined}
        onPointerDownCapture={tools ? (e) => {
          if (e.shiftKey && e.button === 0) {
            panRef.current = { x0: e.clientX, win: winRef.current };
            setPanning(true);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            e.stopPropagation();
            e.preventDefault();
          }
        } : undefined}
        onPointerMove={tools ? (e) => {
          const p = panRef.current;
          if (!p || !wrapRef.current) return;
          const plotW = Math.max(1, wrapRef.current.getBoundingClientRect().width - PLOT_LEFT - PLOT_RIGHT);
          pan((-(e.clientX - p.x0) / plotW) * (p.win[1] - p.win[0]), p.win);
        } : undefined}
        onPointerUp={tools ? () => { panRef.current = null; setPanning(false); } : undefined}
        className={`rounded-md outline-none ${tools ? "focus-visible:ring-2 focus-visible:ring-accent/40" : ""}`}
        style={{
          width: "100%",
          height: tools ? height + 30 : height,
          userSelect: drag || panning ? "none" : undefined,
          cursor: panning ? "grabbing" : tools ? "crosshair" : undefined,
        }}
      >
        <ResponsiveContainer>
          <ComposedChart
            data={rows}
            margin={{ top: 8, right: PLOT_RIGHT, bottom: 0, left: 4 }}
            onMouseDown={tools ? (st) => { if (panRef.current) return; const l = label(st); if (l) setDrag({ a: l, b: l }); } : undefined}
            onMouseMove={tools ? (st) => { const l = label(st); if (drag && l) setDrag({ ...drag, b: l }); } : undefined}
            onMouseUp={tools ? finishDrag : undefined}
            onMouseLeave={tools ? () => setDrag(null) : undefined}
          >
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey={x} tickFormatter={(v) => fmtX(v, locale)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--border)" minTickGap={28} />
            <YAxis tickFormatter={(v) => fmt(format, v, locale)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--border)" width={PLOT_LEFT - 4} domain={yDomain ?? ["auto", "auto"]} />
            <Tooltip
              labelFormatter={(v, payload) =>
                `${fmtX(v, locale)}${!payload?.length || payload.every((p) => p.value == null) ? ` · ${t(gapKindAt(String(v)) === "absent" ? "chart.absent" : "chart.gap")}` : ""}`}
              formatter={(v: unknown, name: unknown) =>
                Array.isArray(v) ? [`${fmt(format, v[0], locale)} – ${fmt(format, v[1], locale)}`, String(name)] : [fmt(format, v, locale), String(name)]
              }
              contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--foreground)" }}
              cursor={{ stroke: "var(--muted)", strokeDasharray: "3 3" }}
            />
            <defs>
              <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(135)">
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--muted)" strokeWidth="1.5" strokeOpacity="0.45" />
              </pattern>
            </defs>
            {visibleGaps.map(({ p, q, kind }) => (
              <ReferenceArea
                key={`gap${p}${kind}`}
                x1={String(data[p][x])}
                x2={String(data[q][x])}
                fill={kind === "nodata" ? "var(--muted)" : `url(#${hatchId})`}
                fillOpacity={kind === "nodata" ? 0.12 : 1}
                stroke="none"
                ifOverflow="hidden"
                label={(q - p) / Math.max(1, b - a) > 0.08 ? { value: t(kind === "nodata" ? "chart.gap" : "chart.absent"), fill: "var(--muted)", fontSize: 10, position: "insideTop" } : undefined}
              />
            ))}
            {bands.map((bd, i) => (
              <Area key={`band${i}`} dataKey={`__band_${bd.low}`} name={bd.label} hide={hidden.has(`__band_${bd.low}`)} stroke="none" fill={color(bd.slot ?? 1)} fillOpacity={0.15} isAnimationActive={false} connectNulls={connectNulls} legendType="square" />
            ))}
            {series.map((s, i) => {
              const c = color(s.slot ?? i + 1);
              const hide = hidden.has(s.key);
              if (s.type === "bar")
                return <Bar key={s.key} dataKey={s.key} name={s.label} hide={hide} fill={c} stackId={s.stack} radius={s.stack ? 0 : [4, 4, 0, 0]} isAnimationActive={false} />;
              if (s.type === "area")
                return <Area key={s.key} dataKey={s.key} name={s.label} hide={hide} stroke={c} fill={c} fillOpacity={0.25} strokeWidth={2} stackId={s.stack} type={s.step ? "stepAfter" : "monotone"} dot={false} isAnimationActive={false} connectNulls={connectNulls} />;
              return <Line key={s.key} dataKey={s.key} name={s.label} hide={hide} stroke={c} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} type={s.step ? "stepAfter" : "monotone"} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={connectNulls} />;
            })}
            {drag && drag.a !== drag.b && <ReferenceArea x1={drag.a} x2={drag.b} fill="var(--accent)" fillOpacity={0.12} strokeOpacity={0} />}
            {tools && (
              <Brush
                key={brushKey}
                dataKey={x}
                height={22}
                startIndex={win[0]}
                endIndex={win[1]}
                travellerWidth={8}
                stroke="var(--border)"
                fill="var(--card)"
                tickFormatter={(v) => fmtX(v, locale)}
                onChange={(r) => {
                  if (r && typeof r.startIndex === "number" && typeof r.endIndex === "number") {
                    const w: Win = [r.startIndex, r.endIndex];
                    winRef.current = w;
                    setWin(w);
                    setRange(w[0] <= 0 && w[1] >= n - 1 ? "max" : "zoom");
                  }
                }}
              />
            )}
            {referenceX && <ReferenceLine x={referenceX} stroke="var(--muted)" strokeDasharray="4 4" label={{ value: referenceLabel ?? "", fill: "var(--muted)", fontSize: 11, position: "insideTopRight" }} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {stats.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-xs tabular">
            <caption className="mb-1 text-left text-[11px] text-muted">{t("chart.stats.caption", { range: rangeText })}</caption>
            <thead>
              <tr className="text-muted">
                <th className="py-0.5 pr-3 text-left font-normal">{t("chart.stats.series")}</th>
                <th className="px-2 text-right font-normal">{t("chart.stats.start")}</th>
                <th className="px-2 text-right font-normal">{t("chart.stats.end")}</th>
                <th className="px-2 text-right font-normal">{t("chart.stats.change")}</th>
                <th className="px-2 text-right font-normal">{t("chart.stats.min")}</th>
                <th className="px-2 text-right font-normal">{t("chart.stats.max")}</th>
                <th className="pl-2 text-right font-normal">{t("chart.stats.avg")}</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.key} className="border-t border-border">
                  <td className="py-0.5 pr-3"><span className="mr-1.5 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: color(s.slot) }} />{s.label}</td>
                  <td className="px-2 text-right">{fmt(format, s.first, locale)}</td>
                  <td className="px-2 text-right">{fmt(format, s.last, locale)}</td>
                  <td className="px-2 text-right">{s.bar ? <span className="text-muted">Σ {fmt(format, s.sum, locale)}</span> : deltaTxt(s)}</td>
                  <td className="px-2 text-right">{fmt(format, s.min, locale)}</td>
                  <td className="px-2 text-right">{fmt(format, s.max, locale)}</td>
                  <td className="pl-2 text-right">{fmt(format, s.avg, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
