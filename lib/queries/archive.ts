// "No longer listed": offers, models and brands that are not in the catalogue any more. Server-only.
// Delisted = last_seen before the latest complete snapshot (same rule as `live` in carList).
// FINN toggles offers off and on (see the rotation analysis), so a delisted offer may come back;
// `offline_count` shows how often it disappeared before.
import { all as rawAll, get as rawGet } from "@/lib/db";
import { latestCompleteSnapshot, latestSnapshot, shiftDay } from "@/lib/queries/explore";

const all = <T,>(sql: string, ...params: unknown[]): T[] => rawAll<T>(sql, ...params).map((r) => ({ ...r }) as T);
const get = <T,>(sql: string, ...params: unknown[]): T | undefined => {
  const r = rawGet<T>(sql, ...params);
  return r ? ({ ...r } as T) : undefined;
};

/** How an offer left: with its last unit, with stock left (rotated out / hidden) or unknown. */
export type ExitKind = "last_unit" | "with_stock" | "unknown";
export const exitKind = (lastAvail: number | null | undefined): ExitKind =>
  lastAvail == null ? "unknown" : lastAvail <= 1 ? "last_unit" : "with_stock";

function cutoffTs(): string | null {
  return (latestCompleteSnapshot() ?? latestSnapshot())?.ts ?? null;
}
/** 'YYYY-MM-DD HH:00' minus h hours */
const minusHours = (ts: string, h: number) => {
  const d = new Date(ts.replace(" ", "T") + ":00Z");
  d.setUTCHours(d.getUTCHours() - h);
  return d.toISOString().slice(0, 16).replace("T", " ");
};

export type DelistedCar = {
  car_id: string; brand: string; model: string; trim_name: string | null; equipment_line: string | null;
  color: string | null; color_hex: string | null; picture: string | null; fuel: string | null; power: number | null;
  first_seen: string; last_seen: string;
  days_listed: number;          // last_seen - first_seen
  days_observed: number;        // days with data
  first_price: number | null; last_price: number | null; min_price: number | null; max_price: number | null;
  price_chg_pct: number | null; // last vs first ab-price
  n_price_changes: number;
  peak_avail: number | null; last_avail: number | null; units_out: number | null;
  msrp: number | null; last_label: string | null; lead_days: number | null;
  offline_count: number;        // confirmed removals incl. the last one
};

export type ArchiveFilter = { brand?: string; model?: string; q?: string; days?: number; exit?: ExitKind; sort?: string; dir?: "asc" | "desc" };
const SORTS: Record<string, string> = {
  gone: "last_seen", listed: "days_listed", price: "last_price", chg: "price_chg_pct", units: "units_out", peak: "peak_avail", brand: "brand, model",
};

const carCte = (where: string) => `
  WITH gone AS (
    SELECT * FROM cars WHERE last_seen < ? ${where}
       -- very recent disappearances count only once the importer confirmed the removal (debounce)
       AND (last_seen < ? OR EXISTS (SELECT 1 FROM events e WHERE e.car_id = cars.car_id AND e.type = 'car_removed' AND e.ts >= cars.last_seen))
  ), d AS (
    SELECT car_id, count(*) days_observed, min(min_b2c) min_price, max(min_b2c) max_price,
           max(avail_max) peak_avail, sum(units_out) units_out
      FROM daily WHERE car_id IN (SELECT car_id FROM gone) GROUP BY car_id
  ), ev AS (
    SELECT car_id, sum(type = 'price_change' AND field = 'min_b2c') n_price_changes, sum(type = 'car_removed') offline_count
      FROM events WHERE car_id IN (SELECT car_id FROM gone) GROUP BY car_id
  ), x AS (
    SELECT g.car_id, g.brand, g.model, g.trim_name, g.equipment_line, g.color, g.color_hex, g.picture, g.fuel, g.power,
           g.first_seen, g.last_seen,
           CAST(round(julianday(substr(g.last_seen, 1, 10)) - julianday(substr(g.first_seen, 1, 10))) AS INTEGER) days_listed,
           coalesce(d.days_observed, 0) days_observed, d.min_price, d.max_price, d.peak_avail, d.units_out,
           coalesce(ev.n_price_changes, 0) n_price_changes, coalesce(ev.offline_count, 0) offline_count,
           (SELECT min_b2c FROM daily WHERE car_id = g.car_id AND min_b2c > 0 ORDER BY day LIMIT 1) first_price,
           coalesce(o.min_b2c, (SELECT min_b2c FROM daily WHERE car_id = g.car_id AND min_b2c > 0 ORDER BY day DESC LIMIT 1)) last_price,
           o.availability last_avail, o.msrp, o.label last_label, o.lead_days
      FROM gone g
      LEFT JOIN d ON d.car_id = g.car_id
      LEFT JOIN ev ON ev.car_id = g.car_id
      LEFT JOIN obs o ON o.snapshot_id = (SELECT id FROM snapshots WHERE ts = g.last_seen) AND o.car_id = g.car_id
  ), y AS (
    SELECT x.*, round((last_price - first_price) * 100.0 / NULLIF(first_price, 0), 2) price_chg_pct FROM x
  )`;

function carWhere(f: ArchiveFilter, cut: string) {
  const w: string[] = [];
  const p: unknown[] = [];
  if (f.brand) { w.push("AND brand = ?"); p.push(f.brand); }
  if (f.model) { w.push("AND model = ?"); p.push(f.model); }
  if (f.days) { w.push("AND last_seen >= ?"); p.push(shiftDay(cut.slice(0, 10), -f.days)); }
  if (f.q) {
    w.push("AND (car_id LIKE ? OR brand LIKE ? OR model LIKE ? OR trim_name LIKE ? OR equipment_line LIKE ? OR color LIKE ?)");
    const like = `%${f.q}%`;
    p.push(like, like, like, like, like, like);
  }
  return { where: w.join(" "), params: p };
}

export function delistedCars(f: ArchiveFilter): DelistedCar[] {
  const cut = cutoffTs();
  if (!cut) return [];
  const { where, params } = carWhere(f, cut);
  const sortCol = SORTS[f.sort ?? ""] ?? "last_seen";
  const dir = f.dir === "asc" ? "ASC" : "DESC";
  const rows = all<DelistedCar>(
    `${carCte(where)} SELECT * FROM y
      ORDER BY ${sortCol.split(",").map((s) => `${s} IS NULL, ${s} ${dir}`).join(", ")}`,
    cut, ...params, minusHours(cut, 6),
  );
  // filtered here: a WHERE on last_avail makes SQLite re-run the correlated subqueries per row
  return f.exit ? rows.filter((r) => exitKind(r.last_avail) === f.exit) : rows;
}

/** Lifetime summary of a single offer (for the car detail page); null if it is still listed. */
export function delistedCar(carId: string): DelistedCar | null {
  const cut = cutoffTs();
  if (!cut) return null;
  return get<DelistedCar>(`${carCte("AND car_id = ?")} SELECT * FROM y`, cut, carId, minusHours(cut, 6)) ?? null;
}

export type DelistedModel = {
  brand: string; model: string; variants: number; first_seen: string; last_seen: string; days_listed: number;
  min_price: number | null; max_price: number | null; last_avg_price: number | null;
  peak_offers: number | null; peak_units: number | null; units_out: number | null; fuels: string | null;
};
/** Models with no live offer any more. */
export function delistedModels(f: { brand?: string; days?: number; q?: string }): DelistedModel[] {
  const cut = cutoffTs();
  if (!cut) return [];
  const w: string[] = [];
  const p: unknown[] = [];
  if (f.brand) { w.push("brand = ?"); p.push(f.brand); }
  if (f.q) { w.push("(brand LIKE ? OR model LIKE ?)"); p.push(`%${f.q}%`, `%${f.q}%`); }
  const having = ["max(last_seen) < ?"];
  const hp: unknown[] = [cut];
  if (f.days) { having.push("max(last_seen) >= ?"); hp.push(shiftDay(cut.slice(0, 10), -f.days)); }
  return all<DelistedModel>(
    `WITH m AS (
       SELECT brand, model, count(*) variants, min(first_seen) first_seen, max(last_seen) last_seen,
              group_concat(DISTINCT fuel) fuels
         FROM cars WHERE brand IS NOT NULL ${w.length ? "AND " + w.join(" AND ") : ""}
        GROUP BY brand, model HAVING ${having.join(" AND ")}
     ), dd AS (
       SELECT d.brand, d.model, d.day, count(*) offers, sum(d.availability) units, avg(d.min_b2c) avg_price,
              min(d.min_b2c) mn, max(d.min_b2c) mx, sum(d.units_out) outs
         FROM daily_cmp d JOIN m ON m.brand = d.brand AND m.model = d.model
        GROUP BY d.brand, d.model, d.day
     ), agg AS (
       SELECT brand, model, min(mn) min_price, max(mx) max_price, max(offers) peak_offers, max(units) peak_units, sum(outs) units_out,
              (SELECT round(avg_price, 2) FROM dd x WHERE x.brand = dd.brand AND x.model = dd.model ORDER BY day DESC LIMIT 1) last_avg_price
         FROM dd GROUP BY brand, model
     )
     SELECT m.*, CAST(round(julianday(substr(m.last_seen, 1, 10)) - julianday(substr(m.first_seen, 1, 10))) AS INTEGER) days_listed,
            agg.min_price, agg.max_price, agg.last_avg_price, agg.peak_offers, agg.peak_units, agg.units_out
       FROM m LEFT JOIN agg ON agg.brand = m.brand AND agg.model = m.model
      ORDER BY m.last_seen DESC`,
    ...p, ...hp,
  );
}

/** Brands with no live offer any more. */
export function delistedBrands() {
  const cut = cutoffTs();
  if (!cut) return [];
  return all<{ brand: string; models: number; variants: number; first_seen: string; last_seen: string }>(
    `SELECT brand, count(DISTINCT model) models, count(*) variants, min(first_seen) first_seen, max(last_seen) last_seen
       FROM cars WHERE brand IS NOT NULL GROUP BY brand HAVING max(last_seen) < ? ORDER BY last_seen DESC`,
    cut,
  );
}

/** Final removals per week (offers whose last sighting falls in that week; models likewise). */
export function delistingsPerWeek(brand?: string) {
  const cut = cutoffTs();
  if (!cut) return [];
  const bf = brand ? "AND brand = ?" : "";
  const bp = brand ? [brand] : [];
  const wk = (col: string) => `date(substr(${col}, 1, 10), '-' || ((strftime('%w', substr(${col}, 1, 10)) + 6) % 7) || ' days')`;
  return all<{ day: string; cars: number; models: number }>(
    `WITH c AS (
       SELECT ${wk("last_seen")} day, count(*) cars FROM cars WHERE last_seen < ? ${bf} GROUP BY 1
     ), m AS (
       SELECT ${wk("ls")} day, count(*) models FROM (
         SELECT max(last_seen) ls FROM cars WHERE brand IS NOT NULL ${bf} GROUP BY brand, model HAVING max(last_seen) < ?
       ) GROUP BY 1
     )
     SELECT c.day, c.cars, coalesce(m.models, 0) models FROM c LEFT JOIN m USING (day) ORDER BY c.day`,
    cut, ...bp, ...bp, cut,
  );
}

export type ArchiveKpis = {
  cars: number; cars30: number; models: number; models90: number; brands: number;
  median_days: number | null; share_last_unit: number | null; share_relisted_before: number | null;
};
export function archiveKpis(rows: DelistedCar[], models: DelistedModel[], brands: number): ArchiveKpis {
  const cut = cutoffTs();
  const d30 = cut ? shiftDay(cut.slice(0, 10), -30) : "";
  const d90 = cut ? shiftDay(cut.slice(0, 10), -90) : "";
  const lifetimes = rows.map((r) => r.days_listed).sort((a, b) => a - b);
  const known = rows.filter((r) => r.last_avail != null);
  return {
    cars: rows.length,
    cars30: rows.filter((r) => r.last_seen >= d30).length,
    models: models.length,
    models90: models.filter((m) => m.last_seen >= d90).length,
    brands,
    median_days: lifetimes.length ? lifetimes[Math.floor(lifetimes.length / 2)] : null,
    share_last_unit: known.length ? (known.filter((r) => (r.last_avail ?? 0) <= 1).length / known.length) * 100 : null,
    share_relisted_before: rows.length ? (rows.filter((r) => r.offline_count > 1).length / rows.length) * 100 : null,
  };
}
