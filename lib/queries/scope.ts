// Analyses for one brand (optionally one model): catalogue over time, presence timelines,
// demand, price moves. Counts are per configuration (FINN card), which stays comparable before
// and after colour variants were captured (2026-12-29); stock/units out include colour variants
// only from then on.
import { all as rawAll, get as rawGet } from "../db.ts";

// plain objects (node:sqlite rows have a null prototype, which client components reject)
const all = <T,>(sql: string, ...p: unknown[]): T[] => rawAll<T>(sql, ...p).map((r) => ({ ...r }) as T);
const get = <T,>(sql: string, ...p: unknown[]): T | undefined => {
  const r = rawGet<T>(sql, ...p);
  return r ? ({ ...r } as T) : undefined;
};
const shiftDay = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export type Scope = { brand: string; model?: string };
const where = (s: Scope, alias = "c") =>
  s.model ? { sql: `${alias}.brand = ? AND ${alias}.model = ?`, p: [s.brand, s.model] } : { sql: `${alias}.brand = ?`, p: [s.brand] };

/** per day: configurations, models, colours, stock, units out, cheapest price */
export function scopeSeries(s: Scope) {
  const w = where(s);
  // units / out / min_price over card colours (comparable across the 2026-12-29 colour-data start);
  // units_all = every colour (complete only from then on)
  return all<{ day: string; configs: number; models: number; offers: number; units: number; units_all: number; out: number; min_price: number | null }>(
    `SELECT d.day, count(DISTINCT coalesce(c.config_id, c.car_id)) configs, count(DISTINCT c.model) models, count(*) offers,
            sum(CASE WHEN d.as_card = 1 THEN d.availability END) units, sum(d.availability) units_all,
            sum(CASE WHEN d.as_card = 1 THEN d.units_out END) out, min(CASE WHEN d.as_card = 1 THEN d.min_b2c END) min_price
       FROM daily d JOIN cars c ON c.car_id = d.car_id
      WHERE ${w.sql} GROUP BY d.day ORDER BY d.day`,
    ...w.p,
  );
}

/** units out per ISO week (Monday) */
export function weeklyOut(s: Scope) {
  const w = where(s);
  return all<{ day: string; out: number }>(
    `SELECT date(d.day, '-' || ((strftime('%w', d.day) + 6) % 7) || ' days') day, sum(d.units_out) out
       FROM daily_cmp d JOIN cars c ON c.car_id = d.car_id
      WHERE ${w.sql} GROUP BY 1 ORDER BY 1`,
    ...w.p,
  );
}

const WEEK = (col: string) => `date(${col}, '-' || ((strftime('%w', ${col}) + 6) % 7) || ' days')`;
const weekOf = (d: string) => {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const addDays = (d: string, n: number) => shiftDay(d, n);
export const DELIST_WINDOW = 7;

/**
 * Real listings / delistings with their stock. A uid change alone is not one: FINN replaces offers
 * with new uids of identical spec, switches the card colour and pulls offers for hours or days.
 * Counted is the *specification* (model · trim · equipment line) disappearing for ≥ 7 days
 * (delist: stock at the last observation) or appearing after ≥ 7 days without it (added: opening
 * stock). Undecidable cases (no data within the window, window not over yet) are left out.
 * Card colours only, like the other flows. `key` = model (brand scope) or configuration.
 */
function realListings(s: Scope, byConfig: boolean) {
  const w = where(s);
  const we = where(s, "e");
  const spec = "c.model || '|' || coalesce(c.trim_name, '') || '|' || coalesce(c.equipment_line, '')";
  const dataDays = all<{ day: string }>("SELECT DISTINCT day FROM daily ORDER BY day").map((r) => r.day);
  const lastDay = dataDays.at(-1) ?? "";
  const present = new Map<string, Set<string>>();
  for (const r of all<{ day: string; k: string }>(`SELECT DISTINCT d.day, ${spec} k FROM daily d JOIN cars c ON c.car_id = d.car_id WHERE ${w.sql}`, ...w.p)) {
    let set = present.get(r.k);
    if (!set) present.set(r.k, (set = new Set()));
    set.add(r.day);
  }
  const daysIn = (from: string, to: string) => dataDays.filter((d) => d > from && d <= to); // (from, to]
  const seen = (k: string, days: string[]) => days.some((d) => present.get(k)?.has(d));
  const key = byConfig ? "coalesce(c.config_id, c.car_id)" : "c.model";
  const out: { day: string; key: string; kind: "added" | "delist"; units: number }[] = [];
  for (const r of all<{ day: string; k: string; key: string; av: number | null }>(
    `SELECT substr(json_extract(e.details, '$.last_seen'), 1, 10) day, ${spec} k, ${key} key, json_extract(e.details, '$.last_availability') av
       FROM events e JOIN cars c ON c.car_id = e.car_id
       JOIN daily d ON d.car_id = e.car_id AND d.day = substr(json_extract(e.details, '$.last_seen'), 1, 10) AND d.as_card = 1
      WHERE e.type = 'car_removed' AND ${we.sql}`,
    ...we.p,
  )) {
    if (!r.av) continue;
    const end = addDays(r.day, DELIST_WINDOW);
    if (end > lastDay) continue; // window not over yet
    const win = daysIn(r.day, end);
    if (win.length < 2 || seen(r.k, win)) continue; // too little data to judge / spec still there
    out.push({ day: r.day, key: r.key, kind: "delist", units: r.av });
  }
  const first = dataDays[0] ?? "";
  for (const r of all<{ day: string; k: string; key: string; av: number | null }>(
    `SELECT e.day, ${spec} k, ${key} key, json_extract(e.details, '$.availability') av
       FROM events e JOIN cars c ON c.car_id = e.car_id JOIN daily d ON d.car_id = e.car_id AND d.day = e.day AND d.as_card = 1
      WHERE e.type = 'car_added' AND ${we.sql} AND json_extract(e.details, '$.gap_days') IS NULL`,
    ...we.p,
  )) {
    if (!r.av || r.day <= first) continue;
    const win = daysIn(addDays(r.day, -DELIST_WINDOW - 1), addDays(r.day, -1));
    if (win.length < 2 || seen(r.k, win)) continue;
    out.push({ day: r.day, key: r.key, kind: "added", units: r.av });
  }
  return out;
}

/**
 * Stock flows per week, four kinds, none netted against another:
 *  out    – stock fell while the offer stayed listed (consecutive scrapes ≤ 26 h apart)
 *  in     – stock rose while listed (restock)
 *  added  – opening stock of really new specifications (see realListings)
 *  delist – stock still there when a specification really disappeared
 * Scrapes are ~1.5 h apart; an in and an out within one interval cancel – out/in are lower bounds.
 */
export function weeklyFlows(s: Scope) {
  const w = where(s);
  const flows = new Map<string, { day: string; out: number; in: number; added: number; delist: number }>();
  const row = (d: string) => {
    let r = flows.get(d);
    if (!r) flows.set(d, (r = { day: d, out: 0, in: 0, added: 0, delist: 0 }));
    return r;
  };
  for (const r of all<{ day: string; out: number; inn: number }>(
    `SELECT ${WEEK("d.day")} day, sum(d.units_out) out, sum(d.units_in) inn
       FROM daily_cmp d JOIN cars c ON c.car_id = d.car_id WHERE ${w.sql} GROUP BY 1`,
    ...w.p,
  )) { const x = row(r.day); x.out = r.out ?? 0; x.in = r.inn ?? 0; }
  for (const r of realListings(s, false)) row(weekOf(r.day))[r.kind] += r.units;
  return [...flows.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** per model (brand scope) / configuration (model scope) in the last `days`: real listings / delistings */
export function flowsBy(s: Scope, asOf: string, days = 30) {
  const from = shiftDay(asOf, -days);
  const m = new Map<string, { added: number; delist: number }>();
  for (const r of realListings(s, !!s.model)) {
    if (r.day <= from) continue;
    const x = m.get(r.key) ?? { added: 0, delist: 0 };
    x[r.kind] += r.units;
    m.set(r.key, x);
  }
  return m;
}

export type Segment = { from: string; to: string };
export type TimelineRow = { key: string; label: string; sub?: string; live: boolean; first: string; last: string; segments: Segment[] };

/**
 * Presence timeline per model (brand scope) or per configuration (model scope). A segment runs
 * while the entity is present on every day that has data; days without any data neither break
 * nor extend it (they are shown as "no data" bands by the timeline component).
 */
export function presenceTimeline(s: Scope): { rows: TimelineRow[]; dataDays: string[] } {
  const w = where(s);
  const byConfig = !!s.model;
  const dataDays = all<{ day: string }>("SELECT DISTINCT day FROM daily ORDER BY day").map((r) => r.day);
  // only a day with a complete scrape can prove absence; partial scrapes neither break nor extend
  const complete = new Set(all<{ day: string }>("SELECT day FROM snapshots GROUP BY day HAVING max(complete) = 1").map((r) => r.day));
  const pres = all<{ k: string; day: string }>(
    `SELECT DISTINCT ${byConfig ? "c.config_id" : "c.model"} k, d.day FROM daily d JOIN cars c ON c.car_id = d.car_id
      WHERE ${w.sql} AND ${byConfig ? "c.config_id" : "c.model"} IS NOT NULL ORDER BY k, d.day`,
    ...w.p,
  );
  const days = new Map<string, Set<string>>();
  for (const r of pres) {
    let set = days.get(r.k);
    if (!set) days.set(r.k, (set = new Set()));
    set.add(r.day);
  }
  const labels = byConfig
    ? new Map(all<{ k: string; label: string; sub: string }>(
        `SELECT config_id k, coalesce(trim_name, '') || CASE WHEN equipment_line IS NOT NULL THEN ' · ' || equipment_line ELSE '' END label,
                coalesce(model_year, '') || CASE WHEN power IS NOT NULL THEN ' · ' || power || ' PS' ELSE '' END sub
           FROM cars c WHERE ${w.sql} GROUP BY config_id`, ...w.p,
      ).map((r) => [r.k, r]))
    : null;
  const rows: TimelineRow[] = [];
  for (const [k, set] of days) {
    const segs: Segment[] = [];
    let cur: Segment | null = null;
    for (const d of dataDays) {
      if (set.has(d)) {
        if (!cur) cur = { from: d, to: d };
        cur.to = d;
      } else if (cur && complete.has(d)) {
        segs.push(cur);
        cur = null;
      }
    }
    const open = cur != null; // not ended by a complete scrape without it
    if (cur) segs.push(cur);
    if (!segs.length) continue;
    const l = labels?.get(k);
    rows.push({
      key: k, label: l ? l.label || k : k, sub: l?.sub || undefined,
      live: open, first: segs[0].from, last: segs[segs.length - 1].to, segments: segs,
    });
  }
  rows.sort((a, b) => Number(b.live) - Number(a.live) || (a.live ? a.first.localeCompare(b.first) : b.last.localeCompare(a.last)));
  return { rows, dataDays };
}

/** units out in the last `days` per model / configuration / colour, with average stock -> turnover */
export function demandBy(s: Scope, by: "model" | "config" | "color", asOf: string, days = 30) {
  const w = where(s);
  const from = shiftDay(asOf, -days);
  const k = by === "model" ? "c.model" : by === "config" ? "c.config_id" : "coalesce(c.color, '?')";
  return all<{ k: string; label: string; out: number; inn: number; avg_stock: number | null; offers: number }>(
    `SELECT ${k} k,
            ${by === "config" ? "min(coalesce(c.trim_name,'') || CASE WHEN c.equipment_line IS NOT NULL THEN ' · ' || c.equipment_line ELSE '' END)" : k} label,
            coalesce(sum(d.units_out), 0) out,
            coalesce(sum(d.units_in), 0) inn,
            round(sum(d.availability) * 1.0 / count(DISTINCT d.day), 1) avg_stock,
            count(DISTINCT c.car_id) offers
       FROM ${by === "color" ? "daily" : "daily_cmp"} d JOIN cars c ON c.car_id = d.car_id
      WHERE ${w.sql} AND d.day > ? GROUP BY 1 HAVING out > 0 OR avg_stock > 0 ORDER BY out DESC, avg_stock DESC`,
    ...w.p, from,
  );
}

/** price changes in the last `days`: counts and the largest moves */
export function priceMoves(s: Scope, asOf: string, days = 30) {
  const w = where(s, "e");
  const from = shiftDay(asOf, -days);
  const sum = get<{ down: number; up: number; avg_down: number | null; avg_up: number | null }>(
    `SELECT sum(pct < 0) down, sum(pct > 0) up, avg(CASE WHEN pct < 0 THEN pct END) avg_down, avg(CASE WHEN pct > 0 THEN pct END) avg_up
       FROM events e WHERE e.type = 'price_change' AND e.field = 'min_b2c' AND e.day > ? AND ${w.sql}`,
    from, ...w.p,
  ) ?? { down: 0, up: 0, avg_down: null, avg_up: null };
  const top = all<{ ts: string; car_id: string; brand: string; model: string; trim_name: string | null; color: string | null; old_value: string; new_value: string; pct: number }>(
    `SELECT e.ts, e.car_id, e.brand, e.model, c.trim_name, c.color, e.old_value, e.new_value, e.pct
       FROM events e LEFT JOIN cars c ON c.car_id = e.car_id
      WHERE e.type = 'price_change' AND e.field = 'min_b2c' AND e.day > ? AND ${w.sql}
      ORDER BY abs(e.pct) DESC LIMIT 8`,
    from, ...w.p,
  );
  return { ...sum, top };
}

/** median lead time (days until available) of the listed offers */
export function medianLead(s: Scope, snapshotId: number): number | null {
  const w = where(s);
  const r = all<{ v: number }>(
    `SELECT o.lead_days v FROM obs o JOIN cars c ON c.car_id = o.car_id
      WHERE o.snapshot_id = ? AND ${w.sql} AND o.lead_days IS NOT NULL ORDER BY o.lead_days`,
    snapshotId, ...w.p,
  );
  if (!r.length) return null;
  return r[Math.floor(r.length / 2)].v;
}

/** typical listing duration of entities that already ended (days) */
export function lifetimes(rows: TimelineRow[]) {
  const dn = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;
  const ended = rows.filter((r) => !r.live).map((r) => dn(r.last) - dn(r.first) + 1).sort((a, b) => a - b);
  return { n: ended.length, median: ended.length ? ended[Math.floor(ended.length / 2)] : null };
}

/** cheapest listed offer of the scope in a snapshot */
export function cheapest(s: Scope, snapshotId: number) {
  const w = where(s);
  return get<{ car_id: string; brand: string; model: string; config_id: string | null; trim_name: string | null; equipment_line: string | null; color: string | null; price: number }>(
    `SELECT c.car_id, c.brand, c.model, c.config_id, c.trim_name, c.equipment_line, c.color, o.min_b2c price
       FROM obs o JOIN cars c ON c.car_id = o.car_id
      WHERE o.snapshot_id = ? AND ${w.sql} AND o.min_b2c > 0 ORDER BY o.min_b2c LIMIT 1`,
    snapshotId, ...w.p,
  );
}

/**
 * Daily ab-price per model (brand scope) or per configuration (model scope): cheapest card colour of the
 * entity that day (daily_cmp, comparable across the colour-data start). Plus current stock for ranking.
 */
export function priceByEntity(s: Scope) {
  const w = where(s);
  const byConfig = !!s.model;
  const k = byConfig ? "coalesce(c.config_id, c.car_id)" : "c.model";
  const rows = all<{ k: string; day: string; v: number }>(
    `SELECT ${k} k, d.day, min(d.min_b2c) v FROM daily_cmp d JOIN cars c ON c.car_id = d.car_id
      WHERE ${w.sql} AND d.min_b2c > 0 GROUP BY 1, 2 ORDER BY 2`,
    ...w.p,
  );
  const meta = all<{ k: string; label: string; units: number | null }>(
    `SELECT ${k} k,
            ${byConfig ? "min(coalesce(c.trim_name,'') || CASE WHEN c.equipment_line IS NOT NULL THEN ' · ' || c.equipment_line ELSE '' END)" : "c.model"} label,
            (SELECT sum(o.availability) FROM obs o JOIN cars c2 ON c2.car_id = o.car_id
              WHERE o.snapshot_id = (SELECT id FROM snapshots WHERE complete = 1 ORDER BY ts DESC LIMIT 1)
                AND ${byConfig ? "coalesce(c2.config_id, c2.car_id)" : "c2.model"} = ${k} AND c2.brand = c.brand ${byConfig ? "AND c2.model = c.model" : ""}) units
       FROM cars c WHERE ${w.sql} GROUP BY 1`,
    ...w.p,
  );
  return { rows, meta };
}
