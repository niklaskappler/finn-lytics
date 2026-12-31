"use client";
// Chart builder for workbench results: chart type, x column, up to 8 y columns, optional
// split column (pivot long → wide, top 8 categories), rendered with the shared TimeChart.
import { useMemo } from "react";
import TimeChart, { type ChartSeries } from "@/components/TimeChart";
import { useI18n } from "@/lib/i18n/client";
import type { TFunction } from "@/lib/i18n/config";
import type { ChartSpec } from "./lib/templates";

export type QueryData = { columns: string[]; rows: unknown[][] };

const isNum = (v: unknown) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)));
const DATE_RE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/;

export function columnKinds(d: QueryData): ("num" | "date" | "text")[] {
  return d.columns.map((_, i) => {
    let nums = 0, dates = 0, seen = 0;
    for (const r of d.rows) {
      const v = r[i];
      if (v == null || v === "") continue;
      seen++;
      if (typeof v === "string" && DATE_RE.test(v)) dates++;
      else if (isNum(v)) nums++;
      if (seen >= 200) break;
    }
    if (!seen) return "text";
    if (dates === seen) return "date";
    if (nums === seen) return "num";
    return "text";
  });
}

/** Sensible default chart for a fresh result. */
export function guessChart(d: QueryData): ChartSpec {
  if (!d.columns.length || !d.rows.length) return { type: "table" };
  const kinds = columnKinds(d);
  const nums = d.columns.filter((_, i) => kinds[i] === "num");
  const nonNum = d.columns.filter((_, i) => kinds[i] !== "num");
  const x = nonNum[0] ?? d.columns[0];
  const xKind = kinds[d.columns.indexOf(x)];
  const ys = nums.filter((c) => c !== x);
  if (!ys.length) return { type: "table", x };
  const type = xKind === "date" ? "line" : "bar";
  if (nonNum.length === 2 && kinds[d.columns.indexOf(nonNum[1])] === "text") {
    return { type, x, y: [ys[0]], split: nonNum[1], stacked: type === "bar" };
  }
  return { type, x, y: ys.slice(0, 8) };
}

export function ChartControls({ data, spec, onChange }: { data: QueryData; spec: ChartSpec; onChange: (s: ChartSpec) => void }) {
  const y = spec.y ?? [];
  const toggleY = (c: string) => {
    if (y.includes(c)) onChange({ ...spec, y: y.filter((v) => v !== c) });
    else if (spec.split) onChange({ ...spec, y: [c] });
    else if (y.length < 8) onChange({ ...spec, y: [...y, c] });
  };
  const { t } = useI18n();
  const sel = "rounded-md border border-border bg-background px-2 py-1 text-sm";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <label className="flex items-center gap-1.5">
        <span className="text-xs text-muted">{t("tools.chart.chart")}</span>
        <select className={sel} value={spec.type} onChange={(e) => onChange({ ...spec, type: e.target.value as ChartSpec["type"] })}>
          <option value="table">{t("tools.chart.type.table")}</option>
          <option value="line">{t("tools.chart.type.line")}</option>
          <option value="bar">{t("tools.chart.type.bar")}</option>
        </select>
      </label>
      {spec.type !== "table" && (
        <>
          <label className="flex items-center gap-1.5">
            <span className="text-xs text-muted">{t("tools.chart.x")}</span>
            <select className={sel} value={spec.x ?? ""} onChange={(e) => onChange({ ...spec, x: e.target.value })}>
              {data.columns.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-xs text-muted">{t("tools.chart.split")}</span>
            <select
              className={sel}
              value={spec.split ?? ""}
              onChange={(e) => onChange({ ...spec, split: e.target.value || undefined, y: e.target.value ? y.slice(0, 1) : y })}
            >
              <option value="">–</option>
              {data.columns.filter((c) => c !== spec.x).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-xs text-muted">{t("tools.chart.format")}</span>
            <select className={sel} value={spec.format ?? "num"} onChange={(e) => onChange({ ...spec, format: e.target.value as ChartSpec["format"] })}>
              <option value="num">{t("tools.chart.format.num")}</option>
              <option value="eur">{t("tools.chart.format.eur")}</option>
              <option value="eur2">{t("tools.chart.format.eur2")}</option>
              <option value="pct">{t("tools.chart.format.pct")}</option>
            </select>
          </label>
          {spec.type === "bar" && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={!!spec.stacked} onChange={(e) => onChange({ ...spec, stacked: e.target.checked })} />
              <span className="text-xs">{t("tools.chart.stacked")}</span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">{spec.split ? t("tools.chart.yWithSplit") : t("tools.chart.yCount", { n: y.length })}</span>
            {data.columns.filter((c) => c !== spec.x && c !== spec.split).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => toggleY(c)}
                className={`rounded-full border px-2 py-0.5 text-xs ${y.includes(c) ? "border-accent bg-accent/15 text-accent" : "border-border text-muted hover:text-foreground"}`}
              >
                {c}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function ResultChart({ data, spec }: { data: QueryData; spec: ChartSpec }) {
  const { t } = useI18n();
  const built = useMemo(() => buildChartData(data, spec, t), [data, spec, t]);
  if (spec.type === "table") return null;
  if ("error" in built) return <div className="py-6 text-center text-sm text-muted">{built.error}</div>;
  return (
    <div>
      <TimeChart data={built.rows} x="__x" series={built.series} format={spec.format ?? "num"} height={340} />
      {built.note && <div className="mt-1 text-xs text-muted">{built.note}</div>}
    </div>
  );
}

function toNum(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function buildChartData(d: QueryData, spec: ChartSpec, t: TFunction): { rows: Record<string, unknown>[]; series: ChartSeries[]; note?: string } | { error: string } {
  const xi = spec.x ? d.columns.indexOf(spec.x) : -1;
  if (xi < 0) return { error: t("tools.chart.pickX") };
  const ys = (spec.y ?? []).map((c) => d.columns.indexOf(c)).filter((i) => i >= 0);
  if (!ys.length) return { error: t("tools.chart.pickY") };
  const type = spec.type === "bar" ? "bar" : "line";
  const stack = spec.type === "bar" && spec.stacked ? "s" : undefined;
  const MAX_POINTS = 5000;

  if (spec.split) {
    const si = d.columns.indexOf(spec.split);
    if (si < 0) return { error: t("tools.chart.splitMissing") };
    const yi = ys[0];
    const freq = new Map<string, number>();
    for (const r of d.rows) {
      const k = String(r[si] ?? "–");
      freq.set(k, (freq.get(k) ?? 0) + 1);
    }
    const cats = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k);
    const catKey = new Map(cats.map((c, i) => [c, `__s${i}`]));
    const byX = new Map<string, Record<string, unknown>>();
    for (const r of d.rows) {
      const k = catKey.get(String(r[si] ?? "–"));
      if (!k) continue;
      const xv = String(r[xi] ?? "");
      let o = byX.get(xv);
      if (!o) { o = { __x: xv }; byX.set(xv, o); }
      o[k] = toNum(r[yi]);
    }
    const rows = [...byX.values()].slice(0, MAX_POINTS);
    return {
      rows,
      series: cats.map((c, i) => ({ key: `__s${i}`, label: c, type, stack })),
      note: freq.size > 8 ? t("tools.chart.topNote", { total: freq.size, col: spec.split }) : undefined,
    };
  }
  const rows = d.rows.slice(0, MAX_POINTS).map((r) => {
    const o: Record<string, unknown> = { __x: r[xi] == null ? "" : String(r[xi]) };
    ys.forEach((yi, j) => { o[`__y${j}`] = toNum(r[yi]); });
    return o;
  });
  return { rows, series: ys.slice(0, 8).map((yi, j) => ({ key: `__y${j}`, label: d.columns[yi], type, stack })) };
}
