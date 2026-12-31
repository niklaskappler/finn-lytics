// Data + statistical extrapolations for /forecasts. Only the latest continuous data segment is used.
import { all } from "@/lib/db";
import { holtForecast, linearTrend, daysUntil, type HoltResult } from "@/lib/forecast";
import { addDays, diffDays, latestSegment, mean, round, weekSql, type Segment } from "./common";
import { priceField } from "./behavior";
import type { TFunction } from "@/lib/i18n/config";

export type Scope = { brand?: string; model?: string };

function scopeSql(s: Scope, alias = ""): { where: string; params: string[] } {
  const a = alias ? alias + "." : "";
  const w: string[] = [];
  const p: string[] = [];
  if (s.brand) { w.push(`${a}brand = ?`); p.push(s.brand); }
  if (s.model) { w.push(`${a}model = ?`); p.push(s.model); }
  return { where: w.length ? " AND " + w.join(" AND ") : "", params: p };
}

export function dayAxis(seg: Segment): string[] {
  return Array.from({ length: seg.days }, (_, i) => addDays(seg.start, i));
}

/** Chain-linked like-for-like index (base 100): mean log day-over-day ratio of offers priced on both days. */
export function chainIndex(rows: { car_id: string; day: string; p: number | null }[], days: string[]): (number | null)[] {
  const byDay = new Map<string, Map<string, number>>();
  for (const r of rows) if (r.p && r.p > 0) (byDay.get(r.day) ?? byDay.set(r.day, new Map()).get(r.day)!).set(r.car_id, r.p);
  const out: (number | null)[] = [];
  let idx: number | null = null;
  let prev: Map<string, number> | null = null;
  for (const d of days) {
    const cur = byDay.get(d);
    if (!cur) { out.push(null); continue; }
    if (idx == null) idx = 100;
    else if (prev) {
      let s = 0, n = 0;
      for (const [k, v] of cur) { const pv = prev.get(k); if (pv) { s += Math.log(v / pv); n++; } }
      if (n) idx *= Math.exp(s / n);
    }
    out.push(idx);
    prev = cur;
  }
  return out;
}

export type FcChart = {
  key: string;
  title: string;
  format: "eur" | "num" | "pct";
  data: Record<string, unknown>[];
  x: string;
  start: string;
  model: Pick<HoltResult, "alpha" | "beta" | "phi" | "rmse" | "n">;
  last: number | null;
  end: number | null;
  lo: number | null;
  hi: number | null;
  unit: string;
};

function buildChart(key: string, title: string, format: FcChart["format"], xs: string[], values: (number | null)[], horizon: number, nextX: (i: number) => string, unit: string, min?: number): FcChart {
  const r = holtForecast(values, horizon, { min });
  // missing days stay gaps in the chart (actual and fitted null); holtForecast bridges them internally for fitting only
  const data: Record<string, unknown>[] = xs.map((x, i) => ({ x, actual: values[i] == null ? null : round(values[i]!, 2), fitted: values[i] == null || r.fitted[i] == null ? null : round(r.fitted[i]!, 2) }));
  let lastIdx = values.length - 1;
  while (lastIdx >= 0 && values[lastIdx] == null) lastIdx--;
  const last = lastIdx >= 0 ? values[lastIdx]! : null;
  if (lastIdx >= 0) Object.assign(data[lastIdx], { forecast: round(last, 2), lo: round(last, 2), hi: round(last, 2) });
  r.forecast.forEach((f, k) => data.push({ x: nextX(k + 1), forecast: round(f.mean, 2), lo: round(f.lo, 2), hi: round(f.hi, 2) }));
  const fin = r.forecast[r.forecast.length - 1];
  return {
    key, title, format, data, x: "x", start: lastIdx >= 0 ? xs[lastIdx] : xs[xs.length - 1], unit,
    model: { alpha: r.alpha, beta: r.beta, phi: r.phi, rmse: r.rmse, n: r.n },
    last, end: fin?.mean ?? null, lo: fin?.lo ?? null, hi: fin?.hi ?? null,
  };
}

export function scopeOptions(brand?: string) {
  const brands = all<{ brand: string; n: number }>(`SELECT brand, count(*) AS n FROM daily_cmp WHERE day = (SELECT max(day) FROM daily_cmp) GROUP BY brand ORDER BY brand`);
  const models = brand
    ? all<{ model: string; n: number }>(`SELECT model, count(*) AS n FROM daily_cmp WHERE day = (SELECT max(day) FROM daily_cmp) AND brand = ? GROUP BY model ORDER BY model`, brand)
    : [];
  return { brands, models };
}

export function forecastCharts(scope: Scope, horizon: number, t: TFunction): { seg: Segment | null; charts: FcChart[] } {
  const seg = latestSegment();
  if (!seg) return { seg, charts: [] };
  const sc = scopeSql(scope);
  const days = dayAxis(seg);
  const agg = all<{ day: string; price: number | null; offers: number; units: number | null }>(
    `SELECT day, avg(min_b2c) AS price, count(*) AS offers, sum(availability) AS units FROM daily_cmp WHERE day >= ? AND day <= ?${sc.where} GROUP BY day`,
    seg.start, seg.end, ...sc.params,
  );
  const m = new Map(agg.map((r) => [r.day, r]));
  const per = all<{ car_id: string; day: string; p: number | null }>(
    `SELECT car_id, day, min_b2c AS p FROM daily_cmp WHERE day >= ? AND day <= ?${sc.where}`,
    seg.start, seg.end, ...sc.params,
  );
  const idx = chainIndex(per, days);
  const next = (k: number) => addDays(seg.end, k);
  const charts: FcChart[] = [
    buildChart("price", t("analytics.fc.c.price"), "eur", days, days.map((d) => m.get(d)?.price ?? null), horizon, next, "€", 0),
    buildChart("index", t("analytics.fc.c.index"), "num", days, idx, horizon, next, t("analytics.fc.u.pts"), 0),
    buildChart("offers", t("analytics.fc.c.offers"), "num", days, days.map((d) => m.get(d)?.offers ?? null), horizon, next, t("analytics.fc.u.offers"), 0),
    buildChart("units", t("analytics.fc.c.units"), "num", days, days.map((d) => m.get(d)?.units ?? null), horizon, next, t("analytics.fc.u.units"), 0),
  ];
  // weekly units_out, full weeks only
  const wk = all<{ week: string; uo: number; nd: number }>(
    `SELECT ${weekSql("day")} AS week, sum(units_out) AS uo, count(DISTINCT day) AS nd FROM daily_cmp WHERE day >= ? AND day <= ? AND interpolated = 0${sc.where} GROUP BY week ORDER BY week`,
    seg.start, seg.end, ...sc.params,
  );
  const full = wk.filter((w) => w.week >= seg.start && addDays(w.week, 6) <= seg.end);
  if (full.length) {
    const weeks: string[] = [];
    for (let w = full[0].week; w <= full[full.length - 1].week; w = addDays(w, 7)) weeks.push(w);
    const wm = new Map(full.map((w) => [w.week, w.uo]));
    const lastW = weeks[weeks.length - 1];
    charts.push(buildChart("units_out", t("analytics.fc.c.unitsOut"), "num", weeks, weeks.map((w) => wm.get(w) ?? null), Math.ceil(horizon / 7), (k) => addDays(lastW, 7 * k), t("analytics.fc.u.unitsWeek"), 0));
  }
  return { seg, charts };
}

export type SellOut = { car_id: string; brand: string; model: string; avail: number; out14: number; slope: number; days: number; r2: number; confidence: string; n: number };

export function sellOutSoon(scope: Scope, horizon: number, seg: Segment): SellOut[] {
  const sc = scopeSql(scope);
  const from = addDays(seg.end, -13) < seg.start ? seg.start : addDays(seg.end, -13);
  const rows = all<{ car_id: string; brand: string; model: string; day: string; a: number | null; uo: number | null }>(
    `SELECT car_id, brand, model, day, availability AS a, units_out AS uo FROM daily_cmp WHERE day >= ? AND day <= ?${sc.where} ORDER BY car_id, day`,
    from, seg.end, ...sc.params,
  );
  const days = Array.from({ length: diffDays(from, seg.end) + 1 }, (_, i) => addDays(from, i));
  const by = new Map<string, typeof rows>();
  for (const r of rows) (by.get(r.car_id) ?? by.set(r.car_id, []).get(r.car_id)!).push(r);
  const out: SellOut[] = [];
  for (const [id, rs] of by) {
    const last = rs[rs.length - 1];
    if (last.day !== seg.end || !last.a || last.a <= 0) continue;
    const dm = new Map(rs.map((r) => [r.day, r.a]));
    const vals = days.map((d) => dm.get(d) ?? null);
    const d = daysUntil(vals, 0, 14);
    if (d == null || d > horizon) continue;
    const lt = linearTrend(vals);
    const conf = lt.n >= 7 && lt.r2 >= 0.7 ? "high" : lt.n >= 5 && lt.r2 >= 0.4 ? "medium" : "low";
    out.push({ car_id: id, brand: last.brand, model: last.model, avail: last.a, out14: rs.reduce((a, r) => a + (r.uo ?? 0), 0), slope: round(lt.slope, 2)!, days: round(d, 1)!, r2: round(lt.r2, 2)!, confidence: conf, n: lt.n });
  }
  return out.sort((a, b) => a.days - b.days);
}

export type DropCand = { car_id: string; brand: string; model: string; avail: number; age: number; price: number | null; modelCuts: number; carCuts: number; sinceChange: number | null; score: number };

/**
 * Heuristic price-drop candidates: offers with high stock, long listing time, in models FINN has
 * cut recently, and without a very recent price change. Score = weighted percentile ranks.
 */
export function dropCandidates(scope: Scope, seg: Segment): DropCand[] {
  const sc = scopeSql(scope, "d");
  const f = priceField();
  const rows = all<{ car_id: string; brand: string; model: string; avail: number; price: number | null; first: string }>(
    `SELECT d.car_id, d.brand, d.model, d.availability AS avail, d.min_b2c AS price,
            (SELECT min(day) FROM daily_cmp x WHERE x.car_id = d.car_id) AS first
     FROM daily_cmp d WHERE d.day = ? AND d.availability >= 3${sc.where}`,
    seg.end, ...sc.params,
  );
  if (!rows.length) return [];
  const modelCuts = new Map<string, number>();
  const carCuts = new Map<string, number>();
  const lastChange = new Map<string, string>();
  if (f) {
    for (const r of all<{ brand: string; model: string; n: number }>(
      `SELECT brand, model, count(*) AS n FROM events WHERE type = 'price_change' AND field = ? AND pct < 0 AND day > date(?, '-60 days') GROUP BY brand, model`, f, seg.end,
    )) modelCuts.set(r.brand + "|" + r.model, r.n);
    for (const r of all<{ car_id: string; n: number; last: string }>(
      `SELECT car_id, sum(pct < 0) AS n, max(day) AS last FROM events WHERE type = 'price_change' AND field = ? GROUP BY car_id`, f,
    )) { carCuts.set(r.car_id, r.n); lastChange.set(r.car_id, r.last); }
  }
  // offers per model for normalisation
  const perModel = new Map<string, number>();
  for (const r of rows) perModel.set(r.brand + "|" + r.model, (perModel.get(r.brand + "|" + r.model) ?? 0) + 1);
  const items = rows.map((r) => {
    const lc = lastChange.get(r.car_id);
    return {
      car_id: r.car_id, brand: r.brand, model: r.model, avail: r.avail, price: r.price,
      age: diffDays(r.first, seg.end),
      modelCuts: modelCuts.get(r.brand + "|" + r.model) ?? 0,
      carCuts: carCuts.get(r.car_id) ?? 0,
      sinceChange: lc ? diffDays(lc, seg.end) : null,
    };
  });
  const rank = (vals: number[]) => {
    const s = [...vals].sort((a, b) => a - b);
    return (v: number) => (s.length > 1 ? s.filter((x) => x < v).length / (s.length - 1) : 0.5);
  };
  const rA = rank(items.map((i) => i.avail)), rG = rank(items.map((i) => i.age)), rM = rank(items.map((i) => i.modelCuts + i.carCuts));
  const rS = rank(items.map((i) => i.sinceChange ?? i.age));
  return items
    .map((i) => ({ ...i, score: round(100 * (0.35 * rA(i.avail) + 0.25 * rG(i.age) + 0.25 * rM(i.modelCuts + i.carCuts) + 0.15 * rS(i.sinceChange ?? i.age)), 0)! }))
    .sort((a, b) => b.score - a.score);
}

export type BrandTrend = { brand: string; offers: number; slope30: number; r2: number; change: number | null; days: number };

/** Like-for-like price trend per brand over the last `window` days of the segment, % per 30 days. */
export function brandTrends(seg: Segment, window = 30): BrandTrend[] {
  const from = addDays(seg.end, -(window - 1)) < seg.start ? seg.start : addDays(seg.end, -(window - 1));
  const days = Array.from({ length: diffDays(from, seg.end) + 1 }, (_, i) => addDays(from, i));
  const rows = all<{ brand: string; car_id: string; day: string; p: number | null }>(
    `SELECT brand, car_id, day, min_b2c AS p FROM daily_cmp WHERE day >= ? AND day <= ?`, from, seg.end,
  );
  const by = new Map<string, typeof rows>();
  for (const r of rows) (by.get(r.brand) ?? by.set(r.brand, []).get(r.brand)!).push(r);
  const out: BrandTrend[] = [];
  for (const [brand, rs] of by) {
    const idx = chainIndex(rs, days);
    const lt = linearTrend(idx);
    const vals = idx.filter((v): v is number => v != null);
    out.push({
      brand,
      offers: new Set(rs.filter((r) => r.day === seg.end).map((r) => r.car_id)).size,
      slope30: round(lt.slope * 30 * (100 / (mean(vals) || 100)), 2)!,
      r2: round(lt.r2, 2)!,
      change: vals.length > 1 ? round(vals[vals.length - 1] / vals[0] * 100 - 100, 2) : null,
      days: days.length,
    });
  }
  return out.filter((b) => b.offers >= 3).sort((a, b) => a.slope30 - b.slope30);
}
