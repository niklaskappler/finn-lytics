// (l) Timing: when does FINN list new offers, remove offers, change prices – and when do units go out?
//
// Methodology (glossary: event_timing):
// - Only complete snapshots from 2025-06 on (earlier runs were partial, presence events unreliable).
// - A snapshot 'YYYY-MM-DD HH:00' (local time, scraped at HH:36) is an "observed hour transition" when the
//   previous complete snapshot is at most 2 h earlier. Only then do we know roughly when something happened
//   (between the previous scrape and HH:36). Events / availability decreases at other snapshots (e.g. the
//   first scrape after the notebook was off overnight) are excluded – they would pile up in the morning.
// - Rates = count / number of observed transitions in that weekday × hour cell ("per observed hour").
// Everything is computed in one pass and cached until the snapshot/event tables change.
import { all, get } from "@/lib/db";
import type { Analysis, AnalysisResult, Block, Ctx } from "./types";
import { addDays, emptyResult, hasData, round } from "./common";

export const METRICS = ["new", "relisted", "removed", "cuts", "ups", "units"] as const;
export type Metric = (typeof METRICS)[number];
const FROM = "2025-06-01";
const MAX_GAP_H = 2;
/** time-of-day buckets by snapshot hour */
export const BUCKETS = [
  { id: "night", from: 0, to: 6 },
  { id: "morning", from: 6, to: 12 },
  { id: "afternoon", from: 12, to: 18 },
  { id: "evening", from: 18, to: 24 },
] as const;

type Grid = number[][]; // [dow 0=Mon..6=Sun][hour 0..23]
const grid = (): Grid => Array.from({ length: 7 }, () => new Array(24).fill(0));

/** Aggregated view for one period (all data or a filtered subset). */
export type Timing = {
  /** observed transitions (≤ 2 h) per cell */
  hours: Grid;
  counts: Record<Metric, Grid>;
  /** events seen in total (incl. those excluded for a > 2 h gap); units out only exist for ≤ 2 h transitions */
  totals: Record<Metric, number>;
  /** events counted (gap ≤ 2 h) */
  counted: Record<Metric, number>;
  snapshots: number;
  transitions: number;
  first: string | null;
  last: string | null;
};

const hoursOf = (ts: string) => Date.UTC(+ts.slice(0, 4), +ts.slice(5, 7) - 1, +ts.slice(8, 10), +ts.slice(11, 13)) / 3600000;
const dowOf = (ts: string) => (new Date(Date.UTC(+ts.slice(0, 4), +ts.slice(5, 7) - 1, +ts.slice(8, 10))).getUTCDay() + 6) % 7;

/** Raw per-snapshot counts, so any period can be aggregated in one cheap pass. */
export type TimingRaw = {
  snaps: { ts: string; valid: boolean; dow: number; h: number }[];
  /** ts -> counts per metric (index = METRICS order) */
  counts: Map<string, number[]>;
};

let rawCache: { key: string; value: TimingRaw } | null = null;
let aggCache: { raw: TimingRaw; value: Timing } | null = null;
/** units out per transition, keyed by `${id}:${pid}:${n_cars}:${prev n_cars}` – survives cache invalidation so
 *  only new (or re-imported) transitions hit the expensive obs self-join. */
const unitsCache = new Map<string, number>();

/** Cache key: changes whenever snapshots are added/touched or the timeline (events) is rebuilt. */
function cacheKey(): string {
  return JSON.stringify(
    get(
      `SELECT (SELECT max(ts) FROM snapshots WHERE complete = 1) AS s, (SELECT count(*) FROM snapshots WHERE complete = 1) AS n,
              (SELECT sum(n_cars) FROM snapshots) AS nc, (SELECT max(id) FROM events) AS e, (SELECT count(*) FROM events) AS ne,
              (SELECT value FROM meta WHERE key = 'timeline_checkpoint') AS cp`,
    ),
  );
}

export function timingRaw(): TimingRaw {
  const key = cacheKey();
  if (rawCache && rawCache.key === key) return rawCache.value;
  const rows = all<{ id: number; ts: string; nc: number | null }>("SELECT id, ts, n_cars AS nc FROM snapshots WHERE complete = 1 AND ts >= ? ORDER BY ts", FROM);
  const snaps: TimingRaw["snaps"] = [];
  const trans: { ts: string; k: string; id: number; pid: number }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], pr = rows[i - 1];
    const gap = pr ? hoursOf(r.ts) - hoursOf(pr.ts) : Infinity;
    const valid = gap > 0 && gap <= MAX_GAP_H;
    snaps.push({ ts: r.ts, valid, dow: dowOf(r.ts), h: +r.ts.slice(11, 13) });
    if (valid) trans.push({ ts: r.ts, k: `${r.id}:${pr.id}:${r.nc}:${pr.nc}`, id: r.id, pid: pr.id });
  }
  const counts = new Map<string, number[]>();
  const add = (mi: number, ts: string, n = 1) => {
    let c = counts.get(ts);
    if (!c) counts.set(ts, (c = new Array(METRICS.length).fill(0)));
    c[mi] += n;
  };
  const MI = Object.fromEntries(METRICS.map((m, i) => [m, i])) as Record<Metric, number>;
  const ev = all<{ ts: string; type: string; pct: number | null; rel: number | null }>(
    `SELECT ts, type, pct, json_extract(details, '$.relisted') AS rel FROM events
     WHERE ts >= ? AND type IN ('car_added', 'car_removed', 'price_change')`,
    FROM,
  );
  for (const e of ev) {
    if (e.type === "car_added") add(e.rel ? MI.relisted : MI.new, e.ts);
    else if (e.type === "car_removed") add(MI.removed, e.ts);
    else if (e.pct != null && e.pct < 0) add(MI.cuts, e.ts);
    else if (e.pct != null && e.pct > 0) add(MI.ups, e.ts);
  }
  // units out: availability decreases of the same offer between consecutive complete snapshots (≤ 2 h apart),
  // computed only for transitions not yet in unitsCache
  const missing = trans.filter((x) => !unitsCache.has(x.k));
  for (let i = 0; i < missing.length; i += 400) {
    const chunk = missing.slice(i, i + 400);
    for (const x of chunk) unitsCache.set(x.k, 0);
    const res = all<{ k: string; units: number }>(
      `WITH v AS (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS pid, json_extract(value, '$[2]') AS k FROM json_each(?))
       SELECT v.k AS k, sum(p.availability - o.availability) AS units
       FROM v JOIN obs o ON o.snapshot_id = v.id JOIN obs p ON p.snapshot_id = v.pid AND p.car_id = o.car_id
       WHERE p.availability > o.availability GROUP BY v.k`,
      JSON.stringify(chunk.map((x) => [x.id, x.pid, x.k])),
    );
    for (const r of res) unitsCache.set(r.k, r.units);
  }
  for (const x of trans) {
    const u = unitsCache.get(x.k) ?? 0;
    if (u) add(MI.units, x.ts, u);
  }
  const value = { snaps, counts };
  rawCache = { key, value };
  return value;
}

/** Aggregate raw counts into weekday × hour grids, optionally only for snapshots passing `filter(ts)`. */
export function aggregate(raw: TimingRaw, filter?: (ts: string) => boolean): Timing {
  const hours = grid();
  const counts = Object.fromEntries(METRICS.map((m) => [m, grid()])) as Record<Metric, Grid>;
  const totals = Object.fromEntries(METRICS.map((m) => [m, 0])) as Record<Metric, number>;
  const counted = { ...totals };
  let transitions = 0, snapshots = 0, first: string | null = null, last: string | null = null;
  for (const s of raw.snaps) {
    if (filter && !filter(s.ts)) continue;
    snapshots++;
    first ??= s.ts;
    last = s.ts;
    if (!s.valid) continue;
    hours[s.dow][s.h]++;
    transitions++;
    const c = raw.counts.get(s.ts);
    if (c) METRICS.forEach((m, i) => { counts[m][s.dow][s.h] += c[i]; counted[m] += c[i]; });
  }
  // totals include events at snapshots that are not usable (gap > 2 h, incomplete snapshot)
  for (const [ts, c] of raw.counts) if (!filter || filter(ts)) METRICS.forEach((m, i) => { totals[m] += c[i]; });
  return { hours, counts, totals, counted, snapshots, transitions, first, last };
}

/** All data since June 2025 (cached). */
export function computeTiming(): Timing {
  const raw = timingRaw();
  if (aggCache?.raw === raw) return aggCache.value;
  const value = aggregate(raw);
  aggCache = { raw, value };
  return value;
}

// ---------------------------------------------------------------- aggregation helpers
const sum = (g: Grid, f: (d: number, h: number) => boolean) => {
  let s = 0;
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) if (f(d, h)) s += g[d][h];
  return s;
};
export type Rate = { n: number; hours: number; rate: number | null };
export function rateWhere(tm: Timing, m: Metric, f: (d: number, h: number) => boolean): Rate {
  const n = sum(tm.counts[m], f), hours = sum(tm.hours, f);
  return { n, hours, rate: hours ? n / hours : null };
}
const inBucket = (b: (typeof BUCKETS)[number]) => (_d: number, h: number) => h >= b.from && h < b.to;
const isWeekend = (d: number) => d >= 5;

export type TimingSummary = {
  metric: Metric;
  avg: Rate;
  byDow: Rate[];
  byHour: Rate[];
  byBucket: Rate[];
  weekday: Rate;
  weekend: Rate;
  peakDow: number;
  peakBucket: number;
  peakHour: number;
};
export function summarize(tm: Timing, m: Metric): TimingSummary {
  const byDow = Array.from({ length: 7 }, (_, d) => rateWhere(tm, m, (dd) => dd === d));
  const byHour = Array.from({ length: 24 }, (_, h) => rateWhere(tm, m, (_d, hh) => hh === h));
  const byBucket = BUCKETS.map((b) => rateWhere(tm, m, inBucket(b)));
  const argmax = (xs: Rate[], minHours = 1) => xs.reduce((best, x, i) => (x.hours >= minHours && (x.rate ?? -1) > (xs[best].rate ?? -1) ? i : best), 0);
  return {
    metric: m,
    avg: rateWhere(tm, m, () => true),
    byDow, byHour, byBucket,
    weekday: rateWhere(tm, m, (d) => !isWeekend(d)),
    weekend: rateWhere(tm, m, (d) => isWeekend(d)),
    peakDow: argmax(byDow),
    peakBucket: argmax(byBucket),
    peakHour: argmax(byHour, 5),
  };
}

/** One-line localized summary for a metric (used in takeaways and the pricing-behaviour card). */
export function sentence(s: TimingSummary, { t, fmt }: Ctx): string {
  const dows = t("analytics.timing.dowLong").split(",");
  const r = (x: number | null) => fmt.num(x, x != null && x < 10 ? 2 : 1);
  const we = s.weekend.rate != null && s.weekday.rate ? s.weekend.rate / s.weekday.rate : null;
  return t("analytics.timing.tk.metric", {
    metric: t(`analytics.timing.m.${s.metric}`),
    dow: dows[s.peakDow],
    dowRate: r(s.byDow[s.peakDow].rate),
    bucket: t(`analytics.timing.bp.${BUCKETS[s.peakBucket].id}`),
    hour: hourWindow(s.peakHour),
    avg: r(s.avg.rate),
    we: we == null ? "–" : t(we < 0.67 ? "analytics.timing.we.less" : we > 1.5 ? "analytics.timing.we.more" : "analytics.timing.we.same", { x: fmt.num(we, 2) }),
  });
}

/** Snapshot hour HH covers changes between the previous scrape (normally HH−1:36) and HH:36. */
export const hourWindow = (h: number) => `${String((h + 23) % 24).padStart(2, "0")}:36–${String(h).padStart(2, "0")}:36`;

// ---------------------------------------------------------------- single view (one period)
function singleView(tm: Timing, m: Metric, ctx: Ctx): AnalysisResult {
    const { t, fmt } = ctx;
    if (!tm.transitions) return emptyResult(t, "analytics.timing.empty");
    const S = Object.fromEntries(METRICS.map((x) => [x, summarize(tm, x)])) as Record<Metric, TimingSummary>;
    const s = S[m];
    const dows = t("analytics.timing.dow").split(",");
    const mLabel = (x: Metric) => t(`analytics.timing.m.${x}`);
    const r = (x: number | null) => (x == null ? null : round(x, x < 10 ? 2 : 1));
    const rTxt = (x: number | null) => fmt.num(x, x != null && x < 10 ? 2 : 1);
    const unit = t(m === "units" ? "analytics.timing.unitUnits" : "analytics.timing.unitEvents");

    // heatmap
    const cg = tm.counts[m];
    const cells = dows.map((dl, d) =>
      Array.from({ length: 24 }, (_, h) => {
        const hrs = tm.hours[d][h], n = cg[d][h];
        const v = hrs ? n / hrs : null;
        return {
          v,
          label: v == null ? "" : fmt.num(v, v < 10 ? 1 : 0),
          weak: hrs > 0 && hrs < 4,
          tip: v == null
            ? t("analytics.timing.tipNone", { dow: dl, win: hourWindow(h) })
            : t("analytics.timing.tip", { dow: dl, win: hourWindow(h), rate: rTxt(v), n, hours: hrs, unit }),
        };
      }),
    );
    const excluded = tm.totals[m] - tm.counted[m];
    const we = s.weekend.rate != null && s.weekday.rate ? s.weekend.rate / s.weekday.rate : null;

    // takeaways
    const tk: string[] = [
      t("analytics.timing.tk.basis", { n: fmt.num(tm.transitions, 0), snaps: fmt.num(tm.snapshots, 0), d0: fmt.date(tm.first), d1: fmt.date(tm.last) }),
      ...(["new", "relisted", "removed", "units", "cuts", "ups"] as Metric[]).filter((x) => S[x].avg.n > 0).map((x) => sentence(S[x], ctx)),
    ];
    const newWe = S.new.weekday.rate ? (S.new.weekend.rate ?? 0) / S.new.weekday.rate : null;
    const unitsWe = S.units.weekday.rate ? (S.units.weekend.rate ?? 0) / S.units.weekday.rate : null;
    if (newWe != null && unitsWe != null)
      tk.push(t(unitsWe > 0.6 && unitsWe > newWe * 1.5 ? "analytics.timing.tk.contrastBooking" : "analytics.timing.tk.contrastOffice", { newWe: fmt.pct((newWe - 1) * 100, true), unitsWe: fmt.pct((unitsWe - 1) * 100, true) }));
    // nightly batch: hour 0 (23:36–00:36) far above the average hour for listings/removals
    const x0 = (x: Metric) => (S[x].byHour[0].rate != null && S[x].avg.rate ? S[x].byHour[0].rate! / S[x].avg.rate : null);
    const newX = x0("new"), remX = x0("removed");
    if (newX != null && remX != null && S.new.byHour[0].hours >= 10 && Math.min(newX, remX) >= 2)
      tk.push(t("analytics.timing.tk.nightly", { newX: fmt.num(newX), remX: fmt.num(remX) }));
    if (tm.totals[m]) tk.push(t("analytics.timing.tk.excluded", { metric: mLabel(m), share: fmt.pct((excluded / tm.totals[m]) * 100, false), n: fmt.num(excluded, 0) }));

    // tables over all metrics
    const allRows = (f: (x: TimingSummary) => Rate[], labels: string[]) =>
      labels.map((label, i) => {
        const row: Record<string, unknown> = { label };
        for (const x of METRICS) row[x] = r(f(S[x])[i].rate);
        row.hours = f(S[m])[i].hours;
        return row;
      });
    const metricCols = METRICS.map((x) => ({ key: x, label: mLabel(x), fmt: "num" as const }));
    const bucketLabels = BUCKETS.map((b) => t(`analytics.timing.b.${b.id}`) + ` (${b.from}–${b.to} h)`);
    // index (Ø = 100) per hour for all metrics → comparable daily profile
    const profile = Array.from({ length: 24 }, (_, h) => {
      const row: Record<string, unknown> = { h: String(h).padStart(2, "0") };
      for (const x of METRICS) {
        const v = S[x].byHour[h], a = S[x].avg.rate;
        row[x] = v.rate != null && a ? round((v.rate / a) * 100, 0) : null;
      }
      return row;
    });
    const weRows = METRICS.map((x) => ({
      label: mLabel(x),
      wd: r(S[x].weekday.rate),
      we: r(S[x].weekend.rate),
      ratio: S[x].weekday.rate ? round(((S[x].weekend.rate ?? 0) / S[x].weekday.rate) * 100 - 100, 0) : null,
      n: S[x].avg.n,
    }));

    const blocks: Block[] = [
      {
        kind: "stats",
        items: [
          { label: t("analytics.timing.st.counted", { metric: mLabel(m) }), value: fmt.num(tm.counted[m], 0), hint: t("analytics.timing.st.countedHint", { total: fmt.num(tm.totals[m], 0) }), info: "event_timing" },
          { label: t("analytics.timing.st.hours"), value: fmt.num(tm.transitions, 0), hint: t("analytics.timing.st.hoursHint", { snaps: fmt.num(tm.snapshots, 0) }), info: "data_gaps" },
          { label: t("analytics.timing.st.avg"), value: rTxt(s.avg.rate), hint: unit },
          { label: t("analytics.timing.st.weekend"), value: we == null ? "–" : fmt.pct((we - 1) * 100), hint: t("analytics.timing.st.weekendHint", { wd: rTxt(s.weekday.rate), we: rTxt(s.weekend.rate) }) },
        ],
      },
      {
        kind: "heatmap",
        title: t("analytics.timing.c.heat", { metric: mLabel(m) }),
        subtitle: t("analytics.timing.c.heatSub", { unit }),
        info: "event_timing",
        span: 2,
        rowLabels: dows,
        colLabels: Array.from({ length: 24 }, (_, h) => String(h)),
        cells,
        legend: t("analytics.timing.c.heatLegend"),
      },
      {
        kind: "chart",
        title: t("analytics.timing.c.dow", { metric: mLabel(m) }),
        subtitle: unit,
        info: "event_timing",
        data: s.byDow.map((x, d) => ({ d: dows[d], rate: r(x.rate) })),
        x: "d",
        series: [{ key: "rate", label: mLabel(m), type: "bar", slot: 1 }],
      },
      {
        kind: "chart",
        title: t("analytics.timing.c.hour", { metric: mLabel(m) }),
        subtitle: t("analytics.timing.c.hourSub", { unit }),
        info: "event_timing",
        data: s.byHour.map((x, h) => ({ h: String(h).padStart(2, "0"), rate: r(x.rate) })),
        x: "h",
        series: [{ key: "rate", label: mLabel(m), type: "bar", slot: 1 }],
      },
      {
        kind: "chart",
        title: t("analytics.timing.c.profile"),
        subtitle: t("analytics.timing.c.profileSub"),
        info: "event_timing",
        span: 2,
        data: profile,
        x: "h",
        series: METRICS.map((x, i) => ({ key: x, label: mLabel(x), slot: [2, 3, 6, 1, 8, 7][i] })),
      },
      {
        kind: "table",
        title: t("analytics.timing.t.we"),
        subtitle: t("analytics.timing.t.weSub"),
        info: "event_timing",
        rows: weRows,
        columns: [
          { key: "label", label: t("analytics.timing.col.metric") },
          { key: "wd", label: t("analytics.timing.col.weekday"), fmt: "num" },
          { key: "we", label: t("analytics.timing.col.weekend"), fmt: "num" },
          { key: "ratio", label: t("analytics.timing.col.weVsWd"), fmt: "spct" },
          { key: "n", label: t("analytics.timing.col.n"), fmt: "int" },
        ],
      },
      {
        kind: "table",
        title: t("analytics.timing.t.bucket"),
        subtitle: t("analytics.timing.t.rateSub"),
        info: "event_timing",
        rows: allRows((x) => x.byBucket, bucketLabels),
        columns: [{ key: "label", label: t("analytics.timing.col.bucket") }, ...metricCols, { key: "hours", label: t("analytics.timing.col.hours"), fmt: "int" as const }],
      },
      {
        kind: "table",
        title: t("analytics.timing.t.dow"),
        subtitle: t("analytics.timing.t.rateSub"),
        info: "event_timing",
        span: 2,
        rows: allRows((x) => x.byDow, t("analytics.timing.dowName").split(",")),
        columns: [{ key: "label", label: t("analytics.timing.col.dow") }, ...metricCols, { key: "hours", label: t("analytics.timing.col.hours"), fmt: "int" as const }],
      },
      { kind: "note", text: t("analytics.timing.note") },
    ];
    return { takeaways: tk, blocks };
}

// ---------------------------------------------------------------- comparison view (periods)
export const PERIODS = ["all", "season", "year", "half", "quarter", "custom"] as const;
export type Period = (typeof PERIODS)[number];
/** periods with fewer observed hour transitions are flagged as unreliable */
export const MIN_HOURS = 150;
const SEASONS = ["winter", "spring", "summer", "autumn"] as const;
export const seasonOf = (month: number) => SEASONS[Math.floor((month % 12) / 3)];
type Group = { id: string; label: string; test: (ts: string) => boolean };

const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

function groupsFor(period: Period, raw: TimingRaw, t: Ctx["t"], fmt: Ctx["fmt"], range: { from: string; to: string }): Group[] {
  const valid = raw.snaps.filter((x) => x.valid).map((x) => x.ts);
  const distinct = (f: (ts: string) => string) => [...new Set(valid.map(f))].sort();
  if (period === "season")
    return SEASONS.map((id) => ({ id, label: t(`analytics.timing.season.${id}`), test: (ts: string) => seasonOf(+ts.slice(5, 7)) === id }));
  if (period === "year") return distinct((ts) => ts.slice(0, 4)).map((y) => ({ id: y, label: y, test: (ts: string) => ts.startsWith(y) }));
  if (period === "half") {
    const k = (ts: string) => `${ts.slice(0, 4)}-H${+ts.slice(5, 7) <= 6 ? 1 : 2}`;
    return distinct(k).map((id) => ({ id, label: t("analytics.timing.half", { h: id.slice(6), y: id.slice(0, 4) }), test: (ts: string) => k(ts) === id }));
  }
  if (period === "quarter") {
    const k = (ts: string) => `${ts.slice(0, 4)}-Q${Math.ceil(+ts.slice(5, 7) / 3)}`;
    return distinct(k).map((id) => ({ id, label: `${id.slice(5)} ${id.slice(0, 4)}`, test: (ts: string) => k(ts) === id }));
  }
  const inR = (ts: string) => ts.slice(0, 10) >= range.from && ts.slice(0, 10) <= range.to;
  return [
    { id: "range", label: t("analytics.timing.custom.range", { from: fmt.date(range.from), to: fmt.date(range.to) }), test: inR },
    { id: "rest", label: t("analytics.timing.custom.rest"), test: (ts: string) => !inR(ts) },
  ];
}

/** Jensen–Shannon distance (base 2, 0 = identical, 1 = disjoint) and total-variation share ("activity that moved")
 *  between the weekday × hour rate distributions of two periods; only cells observed in both periods. */
export function jsDistance(a: Timing, b: Timing, m: Metric): { js: number; tv: number; cells: number } | null {
  const pa: number[] = [], pb: number[] = [];
  for (let d = 0; d < 7; d++)
    for (let h = 0; h < 24; h++)
      if (a.hours[d][h] && b.hours[d][h]) {
        pa.push(a.counts[m][d][h] / a.hours[d][h]);
        pb.push(b.counts[m][d][h] / b.hours[d][h]);
      }
  const sa = pa.reduce((x, y) => x + y, 0), sb = pb.reduce((x, y) => x + y, 0);
  if (!sa || !sb) return null;
  let js = 0, tv = 0;
  for (let i = 0; i < pa.length; i++) {
    const x = pa[i] / sa, y = pb[i] / sb, mm = (x + y) / 2;
    if (x) js += 0.5 * x * Math.log2(x / mm);
    if (y) js += 0.5 * y * Math.log2(y / mm);
    tv += 0.5 * Math.abs(x - y);
  }
  return { js: Math.sqrt(Math.max(0, js)), tv, cells: pa.length };
}

/** Shape metrics of one summary: weekend share (exposure-normalised), share of the hour profile at 0 (nightly batch) and 12 (midday). */
export function shape(s: TimingSummary) {
  const wd = s.weekday.rate ?? 0, we = s.weekend.rate ?? 0;
  const hr = s.byHour.map((x) => x.rate ?? 0);
  const tot = hr.reduce((a, b) => a + b, 0);
  return {
    weShare: wd + we ? (2 * we) / (2 * we + 5 * wd) : null,
    night: tot ? hr[0] / tot : null,
    midday: tot ? hr[12] / tot : null,
  };
}

function compareView(raw: TimingRaw, groups: Group[], m: Metric, ctx: Ctx, chrono: boolean): AnalysisResult {
  const { t, fmt } = ctx;
  const G = groups
    .map((g) => {
      const tm = aggregate(raw, g.test);
      const S = Object.fromEntries(METRICS.map((x) => [x, summarize(tm, x)])) as Record<Metric, TimingSummary>;
      return { ...g, tm, S, thin: tm.transitions < MIN_HOURS };
    })
    .filter((g) => g.tm.transitions > 0);
  if (!G.length) return emptyResult(t, "analytics.timing.empty");
  const dows = t("analytics.timing.dow").split(",");
  const dowsLong = t("analytics.timing.dowLong").split(",");
  const mLabel = (x: Metric) => t(`analytics.timing.m.${x}`);
  const r = (x: number | null) => (x == null ? null : round(x, x < 10 ? 2 : 1));
  const pc = (x: number | null) => (x == null ? null : round(x * 100, 1));
  const ok = G.filter((g) => !g.thin);
  const thinTxt = t("analytics.timing.cmp.thin", { n: MIN_HOURS });

  // strategy comparison table
  const rows = G.map((g, i) => {
    const s = g.S[m], sh = shape(s);
    const prev = i > 0 ? jsDistance(G[i - 1].tm, g.tm, m) : null;
    const row: Record<string, unknown> = {
      label: g.label,
      hours: g.tm.transitions,
      peakDow: s.avg.n ? dows[s.peakDow] : "–",
      peakHour: s.avg.n ? hourWindow(s.peakHour) : "–",
      weShare: pc(sh.weShare),
      night: pc(sh.night),
      midday: pc(sh.midday),
      js: prev ? round(prev.js, 2) : null,
      tv: prev ? pc(prev.tv) : null,
      flag: g.thin ? thinTxt : "",
    };
    for (const x of METRICS) row[x] = r(g.S[x].avg.rate);
    return row;
  });
  const nightRows = G.map((g) => {
    const row: Record<string, unknown> = { label: g.label, hours: g.tm.transitions, flag: g.thin ? thinTxt : "" };
    for (const x of METRICS) row[x] = pc(shape(g.S[x]).night);
    return row;
  });
  // overlaid indexed profiles (Ø of the period = 100)
  const idx = (x: Rate, avg: Rate) => (x.rate != null && avg.rate ? round((x.rate / avg.rate) * 100, 0) : null);
  const series = G.map((g, i) => ({ key: "g" + i, label: g.label + (g.thin ? " *" : ""), slot: i + 1, dashed: g.thin }));
  const dowProfile = dows.map((dl, d) => Object.fromEntries([["d", dl], ...G.map((g, i) => ["g" + i, idx(g.S[m].byDow[d], g.S[m].avg)])]));
  const hourProfile = Array.from({ length: 24 }, (_, h) => Object.fromEntries([["h", String(h).padStart(2, "0")], ...G.map((g, i) => ["g" + i, idx(g.S[m].byHour[h], g.S[m].avg)])]));
  // small multiples
  const heat = G.map((g): Block => {
    const cg = g.tm.counts[m];
    const unit = t(m === "units" ? "analytics.timing.unitUnits" : "analytics.timing.unitEvents");
    return {
      kind: "heatmap",
      compact: true,
      title: g.label,
      subtitle: t("analytics.timing.cmp.heatSub", { hours: fmt.num(g.tm.transitions, 0), n: fmt.num(g.tm.counted[m], 0) }) + (g.thin ? ` · ${thinTxt}` : ""),
      info: "event_timing",
      rowLabels: dows,
      colLabels: Array.from({ length: 24 }, (_, h) => (h % 3 === 0 ? String(h) : "")),
      cells: dows.map((dl, d) =>
        Array.from({ length: 24 }, (_, h) => {
          const hrs = g.tm.hours[d][h], n = cg[d][h], v = hrs ? n / hrs : null;
          return {
            v, label: "", weak: hrs > 0 && hrs < 4,
            tip: v == null ? t("analytics.timing.tipNone", { dow: dl, win: hourWindow(h) }) : t("analytics.timing.tip", { dow: dl, win: hourWindow(h), rate: fmt.num(v, v < 10 ? 2 : 1), n, hours: hrs, unit }),
          };
        }),
      ),
    };
  });

  // takeaways
  const tk: string[] = [
    t("analytics.timing.cmp.tk.basis", { n: G.length, list: G.map((g) => g.label).join(", "), thin: G.filter((g) => g.thin).length, min: MIN_HOURS }),
  ];
  const base = 1 / 24;
  for (const x of ["new", "removed"] as Metric[]) {
    const sh = ok.map((g) => ({ g, v: shape(g.S[x]).night ?? 0 }));
    if (sh.length < 2) break;
    const list = sh.map((z) => `${z.g.label} ${fmt.pct(z.v * 100, false)}`).join(", ");
    const firstBig = sh.findIndex((z) => z.v >= 3 * base);
    const vars = { metric: mLabel(x), list };
    const vs = sh.map((z) => z.v), top = sh[vs.indexOf(Math.max(...vs))];
    // appeared/gone only make sense for chronological periods (not for seasons, which mix years)
    if (chrono && firstBig > 0 && sh.slice(0, firstBig).every((z) => z.v < 2 * base)) tk.push(t("analytics.timing.cmp.tk.nightAppeared", { ...vars, period: sh[firstBig].g.label }));
    else if (chrono && firstBig >= 0 && sh[sh.length - 1].v < 2 * base) tk.push(t("analytics.timing.cmp.tk.nightGone", { ...vars, period: sh[sh.length - 1].g.label }));
    else if (Math.min(...vs) >= 3 * base && Math.max(...vs) < 1.5 * Math.min(...vs)) tk.push(t("analytics.timing.cmp.tk.nightAlways", vars));
    else tk.push(t("analytics.timing.cmp.tk.nightMixed", { ...vars, period: top.g.label }));
  }
  if (ok.length >= 2) {
    // seasons: winter vs summer if both are reliable, else first vs last
    const win = ok.find((g) => g.id === "winter"), sum = ok.find((g) => g.id === "summer");
    const [a, b] = !chrono && win && sum ? [sum, win] : [ok[0], ok[ok.length - 1]];
    for (const x of ["new", "units", "cuts"] as Metric[]) {
      const sa = a.S[x], sb = b.S[x];
      if (!sa.avg.n || !sb.avg.n) continue;
      const v = {
        metric: mLabel(x), p1: a.label, p2: b.label,
        dow1: dowsLong[sa.peakDow], dow2: dowsLong[sb.peakDow],
        b1: t(`analytics.timing.bp.${BUCKETS[sa.peakBucket].id}`), b2: t(`analytics.timing.bp.${BUCKETS[sb.peakBucket].id}`),
        h1: hourWindow(sa.peakHour), h2: hourWindow(sb.peakHour),
        r1: fmt.num(sa.avg.rate, 2), r2: fmt.num(sb.avg.rate, 2),
        pct: fmt.pct(sa.avg.rate ? ((sb.avg.rate ?? 0) / sa.avg.rate - 1) * 100 : null),
      };
      tk.push(t(sa.peakDow === sb.peakDow && sa.peakBucket === sb.peakBucket ? "analytics.timing.cmp.tk.peakSame" : "analytics.timing.cmp.tk.peakShift", v));
    }
    const wa = shape(a.S.units).weShare, wb = shape(b.S.units).weShare;
    if (wa != null && wb != null) tk.push(t("analytics.timing.cmp.tk.weekend", { p1: a.label, p2: b.label, a: fmt.pct(wa * 100, false), b: fmt.pct(wb * 100, false) }));
    // biggest shape change between consecutive reliable periods
    let best: { a: string; b: string; js: number; tv: number } | null = null;
    for (let i = 1; i < ok.length; i++) {
      const d = jsDistance(ok[i - 1].tm, ok[i].tm, m);
      if (d && (!best || d.js > best.js)) best = { a: ok[i - 1].label, b: ok[i].label, js: d.js, tv: d.tv };
    }
    if (best) tk.push(t("analytics.timing.cmp.tk.shift", { metric: mLabel(m), a: best.a, b: best.b, js: fmt.num(best.js, 2), tv: fmt.pct(best.tv * 100, false) }));
  }

  const metricCols = METRICS.map((x) => ({ key: x, label: mLabel(x), fmt: "num" as const }));
  const blocks: Block[] = [
    { kind: "note", title: t("analytics.timing.cmp.noteTitle"), info: "event_timing", text: t("analytics.timing.cmp.note", { min: MIN_HOURS }), tone: "accent" },
    {
      kind: "table",
      title: t("analytics.timing.cmp.t.strategy"),
      subtitle: t("analytics.timing.cmp.t.strategySub", { metric: mLabel(m) }),
      info: "event_timing",
      span: 2,
      rows,
      columns: [
        { key: "label", label: t("analytics.timing.cmp.col.period") },
        { key: "hours", label: t("analytics.timing.col.hours"), fmt: "int", info: "data_gaps" },
        ...metricCols,
        { key: "peakDow", label: t("analytics.timing.cmp.col.peakDow") },
        { key: "peakHour", label: t("analytics.timing.cmp.col.peakHour") },
        { key: "weShare", label: t("analytics.timing.cmp.col.weShare"), fmt: "pct" },
        { key: "night", label: t("analytics.timing.cmp.col.night"), fmt: "pct", info: "nightly_batch" },
        { key: "midday", label: t("analytics.timing.cmp.col.midday"), fmt: "pct" },
        { key: "js", label: t("analytics.timing.cmp.col.js"), fmt: "ratio", info: "js_distance" },
        { key: "tv", label: t("analytics.timing.cmp.col.tv"), fmt: "pct", info: "js_distance" },
        { key: "flag", label: t("analytics.col.note") },
      ],
    },
    {
      kind: "table",
      title: t("analytics.timing.cmp.t.night"),
      subtitle: t("analytics.timing.cmp.t.nightSub"),
      info: "nightly_batch",
      span: 2,
      rows: nightRows,
      columns: [{ key: "label", label: t("analytics.timing.cmp.col.period") }, ...METRICS.map((x) => ({ key: x, label: mLabel(x), fmt: "pct" as const })), { key: "hours", label: t("analytics.timing.col.hours"), fmt: "int" as const }, { key: "flag", label: t("analytics.col.note") }],
    },
    { kind: "chart", title: t("analytics.timing.cmp.c.dow", { metric: mLabel(m) }), subtitle: t("analytics.timing.cmp.c.profileSub"), info: "event_timing", data: dowProfile, x: "d", series },
    { kind: "chart", title: t("analytics.timing.cmp.c.hour", { metric: mLabel(m) }), subtitle: t("analytics.timing.cmp.c.profileSub"), info: "event_timing", data: hourProfile, x: "h", series },
    { kind: "note", text: t("analytics.timing.cmp.heatNote", { metric: mLabel(m) }) },
    ...heat,
  ];
  return { takeaways: tk, blocks };
}

// ---------------------------------------------------------------- analysis
export const timing: Analysis = {
  slug: "timing",
  glossary: ["event_timing", "nightly_batch", "js_distance", "seasonality", "relisting", "units_out", "price_cut_rate", "snapshot_coverage", "data_gaps"],
  options: [
    { param: "m", label: "analytics.timing.opt.metric", values: METRICS.map((m) => [m, `analytics.timing.m.${m}`] as [string, string]) },
    { param: "period", label: "analytics.timing.opt.period", values: PERIODS.map((x) => [x, `analytics.timing.period.${x}`] as [string, string]) },
  ],
  range: { param: "period", value: "custom" },
  run(p, ctx) {
    const { t, fmt } = ctx;
    if (!hasData()) return emptyResult(t);
    const m: Metric = (METRICS as readonly string[]).includes(p.m ?? "") ? (p.m as Metric) : "new";
    const period: Period = (PERIODS as readonly string[]).includes(p.period ?? "") ? (p.period as Period) : "all";
    if (period === "all") return singleView(computeTiming(), m, ctx);
    const raw = timingRaw();
    const lastDay = raw.snaps[raw.snaps.length - 1]?.ts.slice(0, 10) ?? "2026-12-31";
    const range = {
      from: isDate(p.from) ? p.from : addDays(lastDay, -89),
      to: isDate(p.to) ? p.to : lastDay,
    };
    const groups = groupsFor(period, raw, t, fmt, range);
    const cmp = compareView(raw, groups, m, ctx, period !== "season" && period !== "custom");
    if (period !== "custom") return cmp;
    const sv = singleView(aggregate(raw, groups[0].test), m, ctx);
    return { takeaways: [...cmp.takeaways, ...sv.takeaways], blocks: [...cmp.blocks, { kind: "note", title: groups[0].label, text: t("analytics.timing.custom.single") }, ...sv.blocks] };
  },
};
