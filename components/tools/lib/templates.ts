// Predefined workbench queries. Relative time windows are anchored at the newest data
// (not 'now'), so templates also work on historic imports.
export type ChartSpec = {
  type: "line" | "bar" | "table";
  x?: string;
  y?: string[];
  split?: string;     // pivot long data: one series per distinct value of this column (≤ 8)
  stacked?: boolean;
  format?: "eur" | "eur2" | "num" | "pct";
};
/** Template definition; name/description are translated via tools.tpl.<id>.name / .desc. */
export type TemplateDef = { id: string; sql: string; chart?: ChartSpec };
export type Template = TemplateDef & { name: string; description: string };

const LATEST = "(SELECT id FROM snapshots ORDER BY complete DESC, ts DESC LIMIT 1)";

export const TEMPLATES: TemplateDef[] = [
  {
    id: "offerHistory",
    sql: `-- Hourly price history of one offer. Replace the car_id below, e.g. 'mg-zs-37460-pebbleblack'
SELECT s.ts, o.min_b2c, o.b2c_12, o.b2c_24, o.availability
FROM obs o
JOIN snapshots s ON s.id = o.snapshot_id
WHERE o.car_id = (SELECT car_id FROM cars ORDER BY last_seen DESC, car_id LIMIT 1)
ORDER BY s.ts`,
    chart: { type: "line", x: "ts", y: ["min_b2c", "b2c_12", "b2c_24"], format: "eur" },
  },
  {
    id: "avgB2c12Brand",
    sql: `SELECT day, brand, ROUND(AVG(b2c_12), 0) AS avg_b2c_12, COUNT(*) AS offers
FROM daily
WHERE b2c_12 IS NOT NULL
GROUP BY day, brand
ORDER BY day, brand`,
    chart: { type: "line", x: "day", y: ["avg_b2c_12"], split: "brand", format: "eur" },
  },
  {
    id: "newModels",
    sql: `SELECT ts, brand, model, car_id,
       coalesce(json_extract(details, '$.new_ever'), 1) AS new_ever, details
FROM events
WHERE type = 'model_added'
  AND day >= date((SELECT MAX(day) FROM events), '-30 days')
ORDER BY ts DESC`,
  },
  {
    id: "priceCuts",
    sql: `SELECT e.ts, e.car_id, e.brand, e.model, e.field,
       CAST(e.old_value AS REAL) AS old_price, CAST(e.new_value AS REAL) AS new_price,
       ROUND(e.pct, 1) AS pct
FROM events e
WHERE e.type = 'price_change' AND e.pct < 0
  AND e.day >= date((SELECT MAX(day) FROM events), '-7 days')
ORDER BY e.pct ASC
LIMIT 50`,
  },
  {
    id: "unitsOutWeek",
    sql: `SELECT strftime('%Y-W%W', day) AS week, brand, SUM(units_out) AS units_out
FROM daily
GROUP BY week, brand
ORDER BY week, brand`,
    chart: { type: "bar", x: "week", y: ["units_out"], split: "brand", stacked: true },
  },
  {
    id: "leasingFuel",
    sql: `SELECT c.fuel, COUNT(*) AS offers,
       ROUND(AVG(o.b2c_12 / o.msrp * 100), 3) AS lf_b2c_12,
       ROUND(AVG(o.min_b2c / o.msrp * 100), 3) AS lf_min_b2c
FROM obs o
JOIN cars c ON c.car_id = o.car_id
WHERE o.snapshot_id = ${LATEST} AND o.msrp > 0
GROUP BY c.fuel
ORDER BY lf_b2c_12`,
    chart: { type: "bar", x: "fuel", y: ["lf_b2c_12", "lf_min_b2c"] },
  },
  {
    id: "b2cB2bRatio",
    sql: `WITH o AS (SELECT * FROM obs WHERE snapshot_id = ${LATEST})
SELECT '06' AS term, ROUND(AVG(b2c_6 / b2b_6), 4) AS ratio, COUNT(b2c_6) AS offers FROM o WHERE b2b_6 > 0
UNION ALL
SELECT '12', ROUND(AVG(b2c_12 / b2b_12), 4), COUNT(b2c_12) FROM o WHERE b2b_12 > 0
UNION ALL
SELECT '18', ROUND(AVG(b2c_18 / b2b_18), 4), COUNT(b2c_18) FROM o WHERE b2b_18 > 0
UNION ALL
SELECT '24', ROUND(AVG(b2c_24 / b2b_24), 4), COUNT(b2c_24) FROM o WHERE b2b_24 > 0`,
    chart: { type: "bar", x: "term", y: ["ratio"] },
  },
  {
    id: "reduced",
    sql: `SELECT o.car_id, c.brand, c.model, c.fuel, o.min_b2c, o.b2c_12,
       json_extract(o.prices_json, '$.b2c_12_old') AS b2c_12_old, o.availability
FROM obs o
JOIN cars c ON c.car_id = o.car_id
WHERE o.snapshot_id = ${LATEST} AND o.label = 'Reduziert'
ORDER BY o.min_b2c`,
  },
  {
    id: "promoGroups",
    sql: `WITH RECURSIVE split(car_id, grp, rest) AS (
  SELECT car_id, '', groups || ','
  FROM obs
  WHERE snapshot_id = ${LATEST} AND groups IS NOT NULL AND groups <> ''
  UNION ALL
  SELECT car_id, TRIM(substr(rest, 1, instr(rest, ',') - 1)), substr(rest, instr(rest, ',') + 1)
  FROM split WHERE rest <> ''
)
SELECT grp AS promo_group, COUNT(DISTINCT car_id) AS offers
FROM split
WHERE grp <> ''
GROUP BY grp
ORDER BY offers DESC`,
    chart: { type: "bar", x: "promo_group", y: ["offers"] },
  },
  {
    id: "coverageDay",
    sql: `SELECT day, COUNT(*) AS snapshots, SUM(complete) AS complete,
       ROUND(AVG(coverage) * 100, 1) AS avg_coverage_pct, MAX(total_results) AS catalogue
FROM snapshots
GROUP BY day
ORDER BY day`,
    chart: { type: "bar", x: "day", y: ["snapshots", "complete"] },
  },
  {
    id: "missingDays",
    sql: `-- Days with fewer than 24 hourly snapshots. Missing hours are not interpolated: no data.
WITH RECURSIVE d(day) AS (
  SELECT MIN(day) FROM snapshots
  UNION ALL
  SELECT date(day, '+1 day') FROM d WHERE day < (SELECT MAX(day) FROM snapshots)
)
SELECT d.day, COUNT(s.id) AS snapshots, 24 - COUNT(s.id) AS hours_without_data
FROM d LEFT JOIN snapshots s ON s.day = d.day
GROUP BY d.day
HAVING COUNT(s.id) < 24
ORDER BY d.day DESC`,
    chart: { type: "bar", x: "day", y: ["hours_without_data"] },
  },
  {
    id: "soldOut",
    sql: `SELECT e.ts, e.car_id, e.brand, e.model, c.fuel, e.old_value AS units_before
FROM events e
LEFT JOIN cars c ON c.car_id = e.car_id
WHERE e.type = 'sold_out'
  AND e.day >= date((SELECT MAX(day) FROM events), '-14 days')
ORDER BY e.ts DESC`,
  },
  {
    id: "leadTime",
    sql: `SELECT c.brand, COUNT(*) AS offers, ROUND(AVG(o.lead_days), 1) AS avg_lead_days,
       MIN(o.lead_days) AS min_lead_days, MAX(o.lead_days) AS max_lead_days, SUM(o.availability) AS units
FROM obs o
JOIN cars c ON c.car_id = o.car_id
WHERE o.snapshot_id = ${LATEST}
GROUP BY c.brand
ORDER BY avg_lead_days`,
    chart: { type: "bar", x: "brand", y: ["avg_lead_days"] },
  },
  {
    id: "catalogueSize",
    sql: `SELECT ts, n_cars, total_results, ROUND(coverage * 100, 1) AS coverage_pct
FROM snapshots
ORDER BY ts`,
    chart: { type: "line", x: "ts", y: ["n_cars", "total_results"] },
  },
  {
    id: "eventsByType",
    sql: `SELECT day, type, COUNT(*) AS n
FROM events
GROUP BY day, type
ORDER BY day, type`,
    chart: { type: "bar", x: "day", y: ["n"], split: "type", stacked: true },
  },
];
