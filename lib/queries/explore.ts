// SQL for the explore pages (overview, changes, cars, brands). Server-only.
import { all as rawAll, get as rawGet } from "@/lib/db";

// node:sqlite returns null-prototype rows, which React refuses to pass to client components.
const all = <T,>(sql: string, ...params: unknown[]): T[] => rawAll<T>(sql, ...params).map((r) => ({ ...r }) as T);
const get = <T,>(sql: string, ...params: unknown[]): T | undefined => {
  const r = rawGet<T>(sql, ...params);
  return r ? ({ ...r } as T) : undefined;
};

// ---------------------------------------------------------------- price columns
export const PRICE_COLS = [
  "min_b2c", "min_b2b",
  "b2c_6", "b2c_12", "b2c_18", "b2c_24",
  "b2b_6", "b2b_12", "b2b_18", "b2b_24",
  "dp_min_b2c", // with down payment = finn.com headline price
] as const;
export type PriceCol = (typeof PRICE_COLS)[number];
export type PriceMode = "b2c" | "b2b" | "dp";
export const TERMS = ["min", "6", "12", "18", "24"] as const;
export type Term = (typeof TERMS)[number];

export function priceCol(term: string | undefined, mode: string | undefined): PriceCol {
  if (mode === "dp") return "dp_min_b2c";
  const m = mode === "b2b" ? "b2b" : "b2c";
  const t = (TERMS as readonly string[]).includes(term ?? "") ? term : "min";
  return (t === "min" ? `min_${m}` : `${m}_${t}`) as PriceCol;
}
const safeCol = (c: string): PriceCol => ((PRICE_COLS as readonly string[]).includes(c) ? (c as PriceCol) : "min_b2c");

// ---------------------------------------------------------------- scopes
export type Scope =
  | { kind: "market" }
  | { kind: "brand"; brand: string }
  | { kind: "model"; brand: string; model: string }
  | { kind: "car"; car_id: string };

function scopeWhere(s: Scope, alias = ""): { sql: string; params: unknown[] } {
  const a = alias ? alias + "." : "";
  switch (s.kind) {
    case "market": return { sql: "1=1", params: [] };
    case "brand": return { sql: `${a}brand = ?`, params: [s.brand] };
    case "model": return { sql: `${a}brand = ? AND ${a}model = ?`, params: [s.brand, s.model] };
    case "car": return { sql: `${a}car_id = ?`, params: [s.car_id] };
  }
}

// ---------------------------------------------------------------- global
export function latestDay(): string | null {
  return get<{ d: string | null }>("SELECT max(day) d FROM daily")?.d ?? null;
}
export function latestSnapshot() {
  return get<{ id: number; ts: string; day: string; total_results: number; n_cars: number; coverage: number; complete: number }>(
    "SELECT * FROM snapshots ORDER BY ts DESC LIMIT 1",
  );
}
export function latestCompleteSnapshot() {
  return get<{ id: number; ts: string; day: string; total_results: number; n_cars: number; coverage: number }>(
    "SELECT * FROM snapshots WHERE complete = 1 ORDER BY ts DESC LIMIT 1",
  );
}
export function hasData(): boolean {
  try {
    return (get<{ n: number }>("SELECT count(*) n FROM (SELECT 1 FROM daily LIMIT 1)")?.n ?? 0) > 0;
  } catch {
    return false;
  }
}
export const shiftDay = (day: string, delta: number) => {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};

export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

// ---------------------------------------------------------------- aggregated daily series
export type SeriesRow = {
  day: string;
  mn: number | null; av: number | null; mx: number | null;
  n: number;            // offers (rows) that day
  np: number;           // offers with a price in the chosen column
  units: number | null; // sum availability
  out: number | null;   // sum units_out
  /** 1 = (some) values of the day reconstructed by formula (down-payment price) */
  der: number;
};

/** time series of groups use only card colours (comparable before/after colour data, see daily_cmp) */
const tbl = (s: Scope) => (s.kind === "car" ? "daily" : "daily_cmp");
export function dailySeries(scope: Scope, col: string): SeriesRow[] {
  const c = safeCol(col);
  const w = scopeWhere(scope);
  return all<SeriesRow>(
    `SELECT day, min(${c}) mn, round(avg(${c}), 2) av, max(${c}) mx, count(*) n, count(${c}) np,
            sum(availability) units, sum(units_out) out, ${c === "dp_min_b2c" ? "max(coalesce(dp_derived, 0))" : "0"} der
       FROM ${tbl(scope)} WHERE ${w.sql} GROUP BY day ORDER BY day`,
    ...w.params,
  );
}

/**
 * Like-for-like price index: per day the geometric mean of per-offer ratios price(d)/price(prev scope day)
 * over offers present (with a price) on both days, chained; base 100 at the first day.
 */
export function priceIndex(scope: Scope, col: string): { day: string; idx: number; pairs: number }[] {
  const c = safeCol(col);
  const w = scopeWhere(scope);
  // Chain-linked like-for-like index: per day, geometric mean of v/pv over offers that also had a
  // price on the previous data day of the scope. Aggregated in JS: joining the two window CTEs in
  // SQLite has no index and took seconds for large brands.
  const days = all<{ day: string }>(`SELECT DISTINCT day FROM ${tbl(scope)} WHERE ${w.sql} ORDER BY day`, ...w.params).map((r) => r.day);
  const prevOf = new Map(days.map((d, i) => [d, i ? days[i - 1] : null]));
  const acc = new Map<string, { s: number; n: number; pairs: number }>();
  const pairs = rawAll<{ day: string; v: number; pv: number | null; pd: string | null }>(
    `SELECT day, v, pv, pd FROM (
        SELECT day, ${c} v, lag(${c}) OVER win pv, lag(day) OVER win pd
          FROM ${tbl(scope)} WHERE ${w.sql} AND ${c} > 0
        WINDOW win AS (PARTITION BY car_id ORDER BY day))
      WHERE pd IS NOT NULL`,
    ...w.params,
  );
  for (const r of pairs) {
    if (r.pd !== prevOf.get(r.day) || !r.pv) continue;
    let a = acc.get(r.day);
    if (!a) acc.set(r.day, (a = { s: 0, n: 0, pairs: 0 }));
    a.pairs++;
    const q = r.v / r.pv;
    if (q >= 0.5 && q <= 2) { a.s += Math.log(q); a.n++; }
  }
  let idx = 100;
  return days.map((day, i) => {
    const a = acc.get(day);
    if (i > 0 && a?.n) idx *= Math.exp(a.s / a.n);
    return { day, idx: Math.round(idx * 100) / 100, pairs: a?.pairs ?? 0 };
  });
}

/** Hourly series for one car from obs (for short ranges). */
export function carHourly(carId: string, col: string, fromTs?: string) {
  const c = safeCol(col);
  return all<{ ts: string; price: number | null; availability: number | null; lead_days: number | null; der: number }>(
    `SELECT s.ts, o.${c} price, o.availability, o.lead_days, ${c === "dp_min_b2c" ? "(o.dp_source = 'derived')" : "0"} der
       FROM obs o JOIN snapshots s ON s.id = o.snapshot_id
      WHERE o.car_id = ? ${fromTs ? "AND s.ts >= ?" : ""} ORDER BY s.ts`,
    ...(fromTs ? [carId, fromTs] : [carId]),
  );
}

const isHourly = (v: string) => v.length > 10;
const tsMs = (v: string) => Date.parse(isHourly(v) ? `${v.slice(0, 13).replace(" ", "T")}:00:00Z` : `${v.slice(0, 10)}T00:00:00Z`);
const hourStr = (ms: number) => new Date(ms).toISOString().slice(0, 13).replace("T", " ") + ":00";
const dayStr = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * No interpolation: insert null rows so charts (TimeChart with connectNulls={false}) break the line
 * wherever data is missing. Daily x ('YYYY-MM-DD'): one null row for every missing day (gap > maxGapDays).
 * Hourly x ('YYYY-MM-DD HH:00'): null rows for the missing hours when consecutive points are > 2 h apart.
 */
export function insertGaps<T extends Record<string, unknown>>(rows: T[], x: string, keys: string[], maxGapDays = 1): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const nullRow = (xv: string) => {
    const r: Record<string, unknown> = { [x]: xv };
    for (const k of keys) r[k] = null;
    return r;
  };
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) {
      const a = String(rows[i - 1][x]);
      const b = String(rows[i][x]);
      const ta = tsMs(a);
      const tb = tsMs(b);
      if (isHourly(a)) {
        const gapH = Math.round((tb - ta) / 3600000);
        if (gapH > 2) {
          // one null row per missing hour (capped – a single row is enough to break the line)
          const n = gapH - 1 <= 24 * 120 ? gapH - 1 : 1;
          for (let h = 1; h <= n; h++) out.push(nullRow(hourStr(ta + h * 3600000)));
        }
      } else {
        const gapD = Math.round((tb - ta) / 86400000);
        if (gapD > maxGapDays) {
          const n = gapD - 1 <= 3000 ? gapD - 1 : 1;
          for (let d = 1; d <= n; d++) out.push(nullRow(dayStr(ta + d * 86400000)));
        }
      }
    }
    out.push({ ...rows[i] });
  }
  return out;
}

/**
 * Periods without any snapshot (scraper not running) as [startMs, endMs) – hours with a snapshot are data.
 * Charts use it to tell "no data collected" from "collected, but not listed". Cached per snapshot count.
 */
let spanCache: { key: string; spans: [number, number][] } | null = null;
export function noDataSpans(): [number, number][] {
  const meta = get<{ n: number; mx: string }>("SELECT count(*) n, max(ts) mx FROM snapshots");
  const key = `${meta?.n}|${meta?.mx}`;
  if (spanCache?.key === key) return spanCache.spans;
  const H = 3600000;
  const hours = rawAll<{ ts: string }>("SELECT ts FROM snapshots ORDER BY ts").map((r) => tsMs(r.ts));
  const spans: [number, number][] = [];
  for (let i = 1; i < hours.length; i++) if (hours[i] - hours[i - 1] > 2 * H) spans.push([hours[i - 1] + H, hours[i]]);
  spanCache = { key, spans };
  return spans;
}

// ---------------------------------------------------------------- events
export type EventDbRow = {
  id: number; ts: string; day: string; type: string; car_id: string | null; brand: string | null; model: string | null;
  field: string | null; old_value: string | null; new_value: string | null; pct: number | null; details: string | null;
};

export type EventFilter = {
  types?: string[];
  brand?: string;
  model?: string;
  car_id?: string;
  /** several offers, e.g. all colours of one configuration */
  car_ids?: string[];
  q?: string;
  from?: string;
  to?: string;
  minDrop?: number; // only price decreases with pct <= -minDrop
  newOnly?: boolean; // *_added events only when first-ever (no relisting / re-adds)
};

function eventWhere(f: EventFilter): { sql: string; params: unknown[] } {
  const w: string[] = [];
  const p: unknown[] = [];
  if (f.types?.length) { w.push(`type IN (${f.types.map(() => "?").join(",")})`); p.push(...f.types); }
  if (f.brand) { w.push("brand = ?"); p.push(f.brand); }
  if (f.model) { w.push("model = ?"); p.push(f.model); }
  if (f.car_id) { w.push("car_id = ?"); p.push(f.car_id); }
  if (f.car_ids) {
    w.push(f.car_ids.length ? `car_id IN (${f.car_ids.map(() => "?").join(",")})` : "0");
    p.push(...f.car_ids);
  }
  if (f.from) { w.push("day >= ?"); p.push(f.from); }
  if (f.to) { w.push("day <= ?"); p.push(f.to); }
  if (f.minDrop != null && f.minDrop > 0) { w.push("type = 'price_change' AND pct <= ?"); p.push(-f.minDrop); }
  if (f.newOnly) {
    w.push(`NOT (type IN ('car_added','model_added','brand_added','config_added') AND (
      coalesce(json_extract(details, '$.relisted'), 0) = 1 OR coalesce(json_extract(details, '$.new_ever'), 1) = 0))`);
  }
  if (f.q) {
    w.push("(car_id LIKE ? OR brand LIKE ? OR model LIKE ? OR field LIKE ? OR old_value LIKE ? OR new_value LIKE ?)");
    const like = `%${f.q}%`;
    p.push(like, like, like, like, like, like);
  }
  return { sql: w.length ? w.join(" AND ") : "1=1", params: p };
}

export function events(f: EventFilter, limit = 100, offset = 0): EventDbRow[] {
  const w = eventWhere(f);
  return all<EventDbRow>(`SELECT * FROM events WHERE ${w.sql} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`, ...w.params, limit, offset);
}
export function eventCount(f: EventFilter): number {
  const w = eventWhere(f);
  return get<{ n: number }>(`SELECT count(*) n FROM events WHERE ${w.sql}`, ...w.params)?.n ?? 0;
}
export function eventDayTypeCounts(f: EventFilter) {
  const w = eventWhere(f);
  return all<{ day: string; type: string; n: number }>(
    `SELECT day, type, count(*) n FROM events WHERE ${w.sql} GROUP BY day, type ORDER BY day`,
    ...w.params,
  );
}

// ---------------------------------------------------------------- lists for filters
export function brandList(): string[] {
  return all<{ brand: string }>("SELECT DISTINCT brand FROM cars WHERE brand IS NOT NULL ORDER BY brand COLLATE NOCASE").map((r) => r.brand);
}
export function modelList(brand?: string): string[] {
  return all<{ model: string }>(
    `SELECT DISTINCT model FROM cars WHERE model IS NOT NULL ${brand ? "AND brand = ?" : ""} ORDER BY model COLLATE NOCASE`,
    ...(brand ? [brand] : []),
  ).map((r) => r.model);
}
export function distinctValues(col: "fuel" | "cartype"): string[] {
  return all<{ v: string }>(`SELECT DISTINCT ${col} v FROM cars WHERE ${col} IS NOT NULL AND ${col} <> '' ORDER BY 1`).map((r) => r.v);
}
/** one row per filter combination with offer counts – lets the /cars dropdowns narrow each other (facets) */
export type FacetCombo = { brand: string; model: string; fuel: string | null; cartype: string | null; label: string | null; live: number; avail: number; n: number };
export function facetCombos(): FacetCombo[] {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  if (!snap) return [];
  return all<FacetCombo>(
    `SELECT c.brand, c.model, nullif(c.fuel, '') fuel, nullif(c.cartype, '') cartype, nullif(o.label, '') label,
            (c.last_seen >= ?) live, (coalesce(o.availability, 0) > 0) avail, count(*) n
       FROM cars c
       LEFT JOIN snapshots s ON s.ts = c.last_seen
       LEFT JOIN obs o ON o.snapshot_id = s.id AND o.car_id = c.car_id
      WHERE c.brand IS NOT NULL AND c.model IS NOT NULL
      GROUP BY 1, 2, 3, 4, 5, 6, 7`,
    snap.ts,
  );
}
export function labelList(): string[] {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  if (!snap) return [];
  return all<{ v: string }>("SELECT DISTINCT label v FROM obs WHERE snapshot_id = ? AND label IS NOT NULL AND label <> '' ORDER BY 1", snap.id).map((r) => r.v);
}

// ---------------------------------------------------------------- overview
export function kpisForDay(day: string) {
  return get<{ offers: number; brands: number; models: number; units: number; avg_price: number | null }>(
    `SELECT count(*) offers, count(DISTINCT brand) brands, count(DISTINCT brand || '|' || model) models,
            sum(availability) units, avg(min_b2c) avg_price
       FROM daily_cmp WHERE day = ?`,
    day,
  );
}
export function medianPriceForDay(day: string): number | null {
  const r = all<{ p: number }>("SELECT min_b2c p FROM daily_cmp WHERE day = ? AND min_b2c IS NOT NULL ORDER BY min_b2c", day);
  if (!r.length) return null;
  const m = Math.floor(r.length / 2);
  return r.length % 2 ? r[m].p : (r[m - 1].p + r[m].p) / 2;
}
export function snapshotKpis(snapshotId: number) {
  return get<{ offers: number; colours: number; brands: number; models: number; units: number; units_cmp: number; avg_price: number | null }>(
    `SELECT count(DISTINCT coalesce(c.config_id, c.car_id)) offers, count(*) colours, count(DISTINCT c.brand) brands,
            count(DISTINCT c.brand || '|' || c.model) models,
            sum(o.availability) units, sum(CASE WHEN o.shown_as IS NULL THEN o.availability END) units_cmp,
            avg(CASE WHEN o.shown_as IS NULL THEN o.min_b2c END) avg_price
       FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ?`,
    snapshotId,
  );
}
export function snapshotMedian(snapshotId: number): number | null {
  const r = all<{ p: number }>("SELECT min_b2c p FROM obs WHERE snapshot_id = ? AND shown_as IS NULL AND min_b2c IS NOT NULL ORDER BY min_b2c", snapshotId);
  if (!r.length) return null;
  const m = Math.floor(r.length / 2);
  return r.length % 2 ? r[m].p : (r[m - 1].p + r[m].p) / 2;
}
export function catalogueSeries() {
  return all<{ day: string; offers: number; units: number; brands: number; models: number; total: number | null }>(
    `SELECT d.day, count(*) offers, sum(d.availability) units, count(DISTINCT d.brand) brands,
            count(DISTINCT d.brand || '|' || d.model) models,
            (SELECT max(total_results) FROM snapshots s WHERE s.day = d.day) total
       FROM daily_cmp d GROUP BY d.day ORDER BY d.day`,
  );
}

export type Mover = {
  car_id: string; brand: string; model: string; trim_name: string | null; color: string | null;
  now: number; before: number; pct: number;
};
/** Per-offer change of a price column between two days (both rows must exist). */
export function priceMovers(dayNow: string, dayBefore: string, col: string, dir: "down" | "up", limit = 10): Mover[] {
  const c = safeCol(col);
  return all<Mover>(
    `SELECT a.car_id, a.brand, a.model, c.trim_name, c.color, a.${c} now, b.${c} before,
            round((a.${c} - b.${c}) * 100.0 / b.${c}, 2) pct
       FROM daily a JOIN daily b ON b.car_id = a.car_id AND b.day = ?
       LEFT JOIN cars c ON c.car_id = a.car_id
      WHERE a.day = ? AND a.${c} > 0 AND b.${c} > 0 AND a.${c} <> b.${c}
      ORDER BY pct ${dir === "down" ? "ASC" : "DESC"} LIMIT ?`,
    dayBefore, dayNow, limit,
  ).filter((m) => (dir === "down" ? m.pct < 0 : m.pct > 0));
}

// ---------------------------------------------------------------- price movers over a period
export type PeriodMover = Mover & { first_day: string; diff: number };

/**
 * Every offer listed (with a price in `col`) on the last day `to` of the period, compared with its
 * price on the first day it was listed within [from, to]. Includes unchanged offers (pct = 0).
 */
export function periodMovers(from: string, to: string, col: string): PeriodMover[] {
  const c = safeCol(col);
  return all<PeriodMover>(
    `WITH f AS (
       SELECT car_id, min(day) d0 FROM daily WHERE day >= ? AND day <= ? AND ${c} > 0 GROUP BY car_id
     )
     SELECT a.car_id, a.brand, a.model, c.trim_name, c.color, f.d0 first_day, b.${c} before, a.${c} now,
            round(a.${c} - b.${c}, 2) diff, round((a.${c} - b.${c}) * 100.0 / b.${c}, 2) pct
       FROM f JOIN daily a ON a.car_id = f.car_id AND a.day = ?
       JOIN daily b ON b.car_id = f.car_id AND b.day = f.d0
       LEFT JOIN cars c ON c.car_id = f.car_id
      WHERE a.${c} > 0 AND f.d0 < ?`,
    from, to, to, to,
  );
}

export type GroupMover = {
  key: string; brand: string; model: string | null;
  n: number; down: number; up: number;
  l4l: number;            // like-for-like change % (geometric mean of now/before)
  avg_diff: number;       // mean € change per offer
  max_cut: number | null; // most negative pct
  max_rise: number | null;
};
/** Aggregate period movers per brand or model (like-for-like over identical offers, min `minOffers`). */
export function groupMovers(rows: PeriodMover[], level: "brand" | "model", minOffers = 3): GroupMover[] {
  const m = new Map<string, { brand: string; model: string | null; lr: number; diff: number; n: number; down: number; up: number; cut: number | null; rise: number | null }>();
  for (const r of rows) {
    const key = level === "brand" ? r.brand : `${r.brand}|${r.model}`;
    const g = m.get(key) ?? { brand: r.brand, model: level === "model" ? r.model : null, lr: 0, diff: 0, n: 0, down: 0, up: 0, cut: null, rise: null };
    g.n++;
    g.lr += Math.log(r.now / r.before);
    g.diff += r.diff;
    if (r.pct < 0) { g.down++; g.cut = g.cut == null ? r.pct : Math.min(g.cut, r.pct); }
    if (r.pct > 0) { g.up++; g.rise = g.rise == null ? r.pct : Math.max(g.rise, r.pct); }
    m.set(key, g);
  }
  return [...m.entries()]
    .filter(([, g]) => g.n >= minOffers)
    .map(([key, g]) => ({
      key, brand: g.brand, model: g.model, n: g.n, down: g.down, up: g.up,
      l4l: Math.round((Math.exp(g.lr / g.n) - 1) * 10000) / 100,
      avg_diff: Math.round((g.diff / g.n) * 100) / 100,
      max_cut: g.cut, max_rise: g.rise,
    }));
}

// ---------------------------------------------------------------- cars catalogue
export type CarListRow = {
  car_id: string; slug: string | null; uid: number | null; picture: string | null; brand: string; model: string; trim_name: string | null; equipment_line: string | null;
  fuel: string | null; cartype: string | null; color: string | null; color_hex: string | null; power: number | null;
  first_seen: string; last_seen: string; live: number;
  min_b2c: number | null; min_b2b: number | null; b2c_12: number | null; msrp: number | null; availability: number | null;
  lead_days: number | null; label: string | null; groups: string | null; lf: number | null; chg30: number | null; shown_as: string | null;
  dp_min_b2c: number | null; dp_source: string | null; dp_amount: number | null; dp_discount: number | null;
};
/** CarListRow / obs → DpPrice input */
export const dpOf = (r: { dp_min_b2c: number | null; dp_source: string | null; dp_amount: number | null; dp_discount: number | null }) =>
  r.dp_min_b2c != null ? { price: r.dp_min_b2c, derived: r.dp_source !== "api", amount: r.dp_amount, discount: r.dp_discount } : null;
export type CarFilter = {
  brand?: string; model?: string; fuel?: string; cartype?: string; label?: string; avail?: boolean; q?: string;
  removed?: boolean; sort?: string; dir?: "asc" | "desc";
};
const CAR_SORTS: Record<string, string> = {
  price: "min_b2c", lf: "lf", avail: "availability", chg30: "chg30", first: "first_seen", brand: "brand, model", lead: "lead_days",
};
export function carList(f: CarFilter, asOfDay: string | null): CarListRow[] {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  if (!snap) return [];
  const w: string[] = [];
  const p: unknown[] = [];
  if (!f.removed) w.push("live = 1");
  if (f.brand) { w.push("brand = ?"); p.push(f.brand); }
  if (f.model) { w.push("model = ?"); p.push(f.model); }
  if (f.fuel) { w.push("fuel = ?"); p.push(f.fuel); }
  if (f.cartype) { w.push("cartype = ?"); p.push(f.cartype); }
  if (f.label) { w.push("label = ?"); p.push(f.label); }
  if (f.avail) w.push("availability > 0");
  if (f.q) {
    // a number also matches the prices: ab-price, finn.com price (with down payment) or net price
    const n = /^\d{2,5}$/.test(f.q.trim()) ? Number(f.q.trim()) : null;
    w.push(`(car_id LIKE ? OR brand LIKE ? OR model LIKE ? OR trim_name LIKE ? OR equipment_line LIKE ? OR color LIKE ?${n !== null ? " OR min_b2c = ? OR dp_min_b2c = ? OR min_b2b = ?" : ""})`);
    const like = `%${f.q}%`;
    p.push(like, like, like, like, like, like);
    if (n !== null) p.push(n, n, n);
  }
  const sortCol = CAR_SORTS[f.sort ?? ""] ?? "min_b2c";
  const dir = f.dir === "desc" ? "DESC" : "ASC";
  const d30 = asOfDay ? shiftDay(asOfDay, -30) : "0000-00-00";
  return all<CarListRow>(
    `WITH base AS (
       SELECT c.car_id, c.slug, c.uid, c.picture, c.brand, c.model, c.trim_name, c.equipment_line, c.fuel, c.cartype, c.color, c.color_hex, c.power,
              c.first_seen, c.last_seen,
              (SELECT id FROM snapshots WHERE ts = c.last_seen) last_snap
         FROM cars c
     ), x AS (
       SELECT b.*, (b.last_seen >= ?) live, o.shown_as, o.min_b2c, o.min_b2b, o.dp_min_b2c, o.dp_source, o.dp_amount, o.dp_discount, o.b2c_12, o.msrp, o.availability, o.lead_days, o.label, o.groups,
              round(o.min_b2c * 100.0 / NULLIF(o.msrp, 0), 2) lf,
              (SELECT round((o.min_b2c - d.min_b2c) * 100.0 / d.min_b2c, 2) FROM daily d
                 WHERE d.car_id = b.car_id AND d.day >= ? AND d.min_b2c > 0 ORDER BY d.day LIMIT 1) chg30
         FROM base b LEFT JOIN obs o ON o.snapshot_id = b.last_snap AND o.car_id = b.car_id
     )
     SELECT * FROM x ${w.length ? "WHERE " + w.join(" AND ") : ""}
     ORDER BY ${sortCol} IS NULL, ${sortCol.split(",").map((s) => `${s} ${dir}`).join(",")}`,
    snap.ts, d30, ...p,
  );
}

// ---------------------------------------------------------------- car detail
export function carById(id: string) {
  return get<Record<string, unknown> & { car_id: string; uid: number | null; brand: string; model: string; equipment_line: string | null; first_seen: string; last_seen: string; picture: string | null; attrs_json: string | null }>(
    "SELECT * FROM cars WHERE car_id = ?", id,
  );
}
/** car_id for an old FINN slug (links from before the switch to uid, renamed colours) */
export function carIdForSlug(slug: string) {
  return get<{ car_id: string }>("SELECT car_id FROM car_slugs WHERE slug = ?", slug)?.car_id ?? null;
}
export function latestObs(carId: string) {
  return get<Record<string, unknown> & { snapshot_id: number; ts: string; prices_json: string | null; km_json: string | null; terms: string | null }>(
    `SELECT o.*, s.ts FROM obs o JOIN snapshots s ON s.id = o.snapshot_id WHERE o.car_id = ? ORDER BY s.ts DESC LIMIT 1`,
    carId,
  );
}
/** Periods of constant (label, groups) for one car. */
export function labelHistory(carId: string) {
  const rows = all<{ ts: string; label: string | null; groups: string | null }>(
    `SELECT s.ts, o.label, o.groups FROM obs o JOIN snapshots s ON s.id = o.snapshot_id WHERE o.car_id = ? ORDER BY s.ts`,
    carId,
  );
  const out: { from: string; to: string; label: string | null; groups: string | null; n: number }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.label === r.label && last.groups === r.groups) { last.to = r.ts; last.n++; }
    else out.push({ from: r.ts, to: r.ts, label: r.label, groups: r.groups, n: 1 });
  }
  return out.reverse();
}
export function carDaily(carId: string) {
  return all<{ day: string; lead_days: number | null; availability: number | null; min_b2c: number | null; units_out: number | null }>(
    "SELECT day, lead_days, availability, min_b2c, units_out FROM daily WHERE car_id = ? ORDER BY day",
    carId,
  );
}
/**
 * Other offers of the same model and equipment line. same_uid (kept as column name) = same
 * configuration family: same trim and model year, i.e. the other colours of this configuration.
 */
export function siblings(car: { car_id: string; uid: number | null; brand: string; model: string; equipment_line: string | null; trim_name?: unknown; model_year?: unknown }) {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  return all<{ car_id: string; color: string | null; color_hex: string | null; picture: string | null; trim_name: string | null; equipment_line: string | null; same_uid: number; live: number; min_b2c: number | null; availability: number | null; shown_as: string | null }>(
    `SELECT c.car_id, c.color, c.color_hex, c.picture, c.trim_name, c.equipment_line,
            (c.trim_name IS ? AND c.model_year IS ?) same_uid,
            (o.car_id IS NOT NULL) live, o.min_b2c, o.availability, o.shown_as
       FROM cars c LEFT JOIN obs o ON o.car_id = c.car_id AND o.snapshot_id = ?
      WHERE c.car_id <> ? AND c.brand = ? AND c.model = ? AND c.equipment_line IS ?
      ORDER BY same_uid DESC, live DESC, o.min_b2c`,
    (car.trim_name as string | null) ?? null, (car.model_year as string | null) ?? null, snap?.id ?? -1,
    car.car_id, car.brand, car.model, car.equipment_line,
  );
}

// ---------------------------------------------------------------- brand / model tables
export type GroupStatRow = {
  key: string; brand: string; model?: string;
  offers: number; models: number; units: number | null; avg_price: number | null; min_price: number | null;
  chg30: number | null; out30: number | null; first_seen: string | null; last_seen: string | null; live: number;
};
/** Stats per brand (groupBy='brand') or per model of a brand. Live = has rows on the latest day. */
export function groupStats(groupBy: "brand" | "model", asOf: string, brand?: string): GroupStatRow[] {
  const d30 = shiftDay(asOf, -30);
  const g = groupBy === "brand" ? "brand" : "brand, model";
  const filt = brand ? "AND brand = ?" : "";
  const bp = brand ? [brand] : [];
  const sel = groupBy === "brand" ? "brand key, brand" : "model key, brand, model";
  const join = groupBy === "brand" ? "USING (brand)" : "USING (brand, model)";
  return all<GroupStatRow>(
    `WITH ent AS (
       SELECT ${sel}, min(first_seen) first_seen, max(last_seen) last_seen FROM cars WHERE brand IS NOT NULL ${filt} GROUP BY ${g}
     ), cur AS (
       SELECT ${groupBy === "brand" ? "d.brand" : "d.brand, d.model"}, count(DISTINCT coalesce(c.config_id, d.car_id)) offers, count(*) colours, count(DISTINCT d.model) models,
              sum(d.availability) units, round(avg(CASE WHEN d.as_card = 1 THEN d.min_b2c END), 2) avg_price, min(d.min_b2c) min_price
         FROM daily d JOIN cars c USING (car_id) WHERE d.day = ? ${filt.replace(/\b(brand)\b/, "d.brand")} GROUP BY ${groupBy === "brand" ? "d.brand" : "d.brand, d.model"}
     ), chg AS (
       SELECT ${groupBy === "brand" ? "a.brand" : "a.brand, a.model"},
              round((exp(avg(ln(a.min_b2c / b.min_b2c))) - 1) * 100, 2) chg30
         FROM daily a JOIN daily b ON b.car_id = a.car_id AND b.day = ?
        WHERE a.day = ? AND a.min_b2c > 0 AND b.min_b2c > 0 ${brand ? "AND a.brand = ?" : ""}
        GROUP BY ${groupBy === "brand" ? "a.brand" : "a.brand, a.model"}
     ), outs AS (
       SELECT ${g}, sum(units_out) out30 FROM daily_cmp WHERE day > ? AND day <= ? ${filt} GROUP BY ${g}
     )
     SELECT ent.*, coalesce(cur.offers, 0) offers, coalesce(cur.models, 0) models, cur.units, cur.avg_price, cur.min_price,
            chg.chg30, outs.out30, (cur.offers IS NOT NULL) live
       FROM ent LEFT JOIN cur ${join} LEFT JOIN chg ${join} LEFT JOIN outs ${join}
      ORDER BY live DESC, offers DESC, key`,
    ...bp, asOf, ...bp, d30, asOf, ...bp, d30, asOf, ...bp,
  );
}

/** Offers (variants) of a model with their latest-day values and 30-day change. */
export function modelOffers(brand: string, model: string, asOf: string) {
  return carList({ brand, model, removed: true, sort: "price" }, asOf);
}

export function brandDayCounts() {
  return all<{ day: string; brand: string; n: number; u: number }>("SELECT day, brand, count(*) n, sum(availability) u FROM daily_cmp GROUP BY day, brand ORDER BY day");
}
