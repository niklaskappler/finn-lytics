// Shared helpers for analyses: data segments, sampling snapshots, pivoting, small stats.
import { all, get } from "@/lib/db";
import type { ChartSeries } from "@/components/TimeChart";
import type { TFunction } from "@/lib/i18n/config";

export type Segment = { start: string; end: string; days: number };

const DAY = 86400000;
export const addDays = (d: string, n: number) => new Date(Date.parse(d.slice(0, 10) + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY);

/** Distinct days present in `daily`, ascending. */
export function dailyDays(): string[] {
  return all<{ day: string }>("SELECT DISTINCT day FROM daily_cmp ORDER BY day").map((r) => r.day);
}

/** Split a sorted day list into continuous segments (gap > maxGap days starts a new one). */
export function segmentsOf(days: string[], maxGap = 7): Segment[] {
  const segs: Segment[] = [];
  let s = days[0];
  for (let i = 1; i <= days.length; i++) {
    if (i === days.length || diffDays(days[i - 1], days[i]) > maxGap) {
      if (s) segs.push({ start: s, end: days[i - 1], days: diffDays(s, days[i - 1]) + 1 });
      s = days[i];
    }
  }
  return segs;
}

export function dataSegments(): Segment[] {
  return segmentsOf(dailyDays());
}

/** Most recent continuous segment of daily data (null if empty). */
export function latestSegment(): Segment | null {
  const s = dataSegments();
  return s.length ? s[s.length - 1] : null;
}

/** Latest complete snapshot (falls back to latest snapshot). */
export function latestSnapshot(): { id: number; ts: string; day: string } | null {
  return (
    get<{ id: number; ts: string; day: string }>("SELECT id, ts, day FROM snapshots WHERE complete = 1 ORDER BY ts DESC LIMIT 1") ??
    get<{ id: number; ts: string; day: string }>("SELECT id, ts, day FROM snapshots ORDER BY ts DESC LIMIT 1") ??
    null
  );
}

/** One snapshot per day (last complete one of the day), for obs-based time series. */
export function dailySnapshots(): { id: number; day: string }[] {
  const rows = all<{ id: number; day: string }>(
    "SELECT max(id) AS id, day FROM snapshots WHERE complete = 1 GROUP BY day ORDER BY day",
  );
  return rows.length ? rows : all<{ id: number; day: string }>("SELECT max(id) AS id, day FROM snapshots GROUP BY day ORDER BY day");
}

/** Monday of the ISO week, SQL expression for a 'YYYY-MM-DD' column. */
export const weekSql = (col: string) => `date(${col}, 'weekday 0', '-6 days')`;

/**
 * Make data gaps visible (no interpolation): insert null rows for missing x values so a chart with
 * connectNulls={false} breaks the line. `step` = 1 for days, 7 for ISO weeks. Short gaps
 * (≤ maxFill missing steps) get one null row per missing day/week; longer gaps (e.g. Aug 2025 → Nov 2026)
 * get null rows only for the first and last missing step so the chart isn't squashed.
 */
export function markGaps<T extends Record<string, unknown>>(rows: T[], x = "day", step = 1, maxFill = 31): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) {
      const a = String(rows[i - 1][x]).slice(0, 10), b = String(rows[i][x]).slice(0, 10);
      const missing = Math.round(diffDays(a, b) / step) - 1;
      if (missing > 0) {
        if (missing <= maxFill) for (let k = 1; k <= missing; k++) out.push({ [x]: addDays(a, k * step) });
        else out.push({ [x]: addDays(a, step) }, { [x]: addDays(b, -step) });
      }
    }
    out.push(rows[i]);
  }
  return out;
}

/**
 * Pivot long rows (x, cat, value) into wide chart rows; keeps top N categories (by total) + "Other".
 */
export function pivot(
  rows: Record<string, unknown>[],
  x: string,
  cat: string,
  val: string,
  opts: { top?: number; share?: boolean; type?: ChartSeries["type"]; stack?: string; order?: string[]; other?: string } = {},
): { data: Record<string, unknown>[]; series: ChartSeries[]; cats: string[] } {
  const top = opts.top ?? 7;
  const totals = new Map<string, number>();
  for (const r of rows) {
    const c = String(r[cat] ?? "–");
    totals.set(c, (totals.get(c) ?? 0) + Number(r[val] ?? 0));
  }
  let cats = opts.order ? opts.order.filter((c) => totals.has(c)) : [...totals.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  const hasOther = cats.length > top + 1;
  const keep = hasOther ? cats.slice(0, top) : cats;
  const keepSet = new Set(keep);
  const byX = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const xv = String(r[x]);
    const c0 = String(r[cat] ?? "–");
    const c = keepSet.has(c0) ? c0 : "Other";
    const o = byX.get(xv) ?? {};
    o[c] = (o[c] ?? 0) + Number(r[val] ?? 0);
    byX.set(xv, o);
  }
  cats = hasOther ? [...keep, "Other"] : keep;
  const keyOf = (c: string) => "s_" + c.replace(/[^A-Za-z0-9]/g, "_");
  const labelOf = (c: string) => (c === "Other" ? opts.other ?? c : c);
  const data = [...byX.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([xv, o]) => {
      const tot = Object.values(o).reduce((a, b) => a + b, 0);
      const row: Record<string, unknown> = { [x]: xv };
      for (const c of cats) row[keyOf(c)] = opts.share ? (tot ? ((o[c] ?? 0) / tot) * 100 : null) : (o[c] ?? 0);
      return row;
    });
  const series: ChartSeries[] = cats.map((c, i) => ({
    key: keyOf(c),
    label: labelOf(c),
    slot: i + 1,
    type: opts.type ?? "line",
    stack: opts.stack,
  }));
  return { data, series, cats };
}

// ---- small stats ----
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const p = (s.length - 1) * q;
  const lo = Math.floor(p), hi = Math.ceil(p);
  return s[lo] + (s[hi] - s[lo]) * (p - lo);
}
export const median = (xs: number[]) => quantile(xs, 0.5);
export function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return NaN;
  const mx = mean(xs.slice(0, n)), my = mean(ys.slice(0, n));
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN;
}
export const round = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Histogram buckets: edges [a,b,c] -> labels "<a", "a–b", ..., "≥c". */
export function histogram(values: number[], edges: number[], label: (lo: number | null, hi: number | null) => string): { bucket: string; n: number; share: number }[] {
  const counts = new Array(edges.length + 1).fill(0);
  for (const v of values) {
    let i = 0;
    while (i < edges.length && v >= edges[i]) i++;
    counts[i]++;
  }
  const tot = values.length || 1;
  return counts.map((n, i) => ({ bucket: label(i === 0 ? null : edges[i - 1], i === edges.length ? null : edges[i]), n, share: round((n / tot) * 100, 1) ?? 0 }));
}

export function hasData(): boolean {
  try {
    return !!get("SELECT 1 AS x FROM daily_cmp LIMIT 1");
  } catch {
    return false;
  }
}

export const emptyResult = (t: TFunction, key = "analytics.common.noData") => ({
  takeaways: [],
  blocks: [{ kind: "note" as const, text: t(key) }],
});
