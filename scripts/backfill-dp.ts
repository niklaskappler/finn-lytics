export {};
// Reconstruct down-payment prices (finn.com headline "ab … €") for observations that have no
// delivered value: price − (down payment + discount) / term, cheapest term. Marked dp_source='derived'.
// Delivered values (dp_source='api') are never touched. Safe to re-run.
//   node --no-warnings scripts/backfill-dp.ts
const { openDb } = await import("../lib/db.ts");
const db = openDb();
const T = "(o.dp_amount + coalesce(o.dp_discount, 0))";
const term = (col: string, months: number, net = false) =>
  `coalesce(o.${col} - ${T} / ${net ? "1.19 / " : ""}${months}.0, 1e9)`;
const minOf = (cols: string[]) => `nullif(min(${cols.join(", ")}), 1e9)`;
const c = minOf([term("b2c_6", 6), term("b2c_12", 12), term("b2c_18", 18), term("b2c_24", 24)]);
const b = minOf([term("b2b_6", 6, true), term("b2b_12", 12, true), term("b2b_18", 18, true), term("b2b_24", 24, true)]);
const t0 = Date.now();
db.exec("BEGIN IMMEDIATE");
// listed offers: from the term prices; without term columns fall back to the ab-price at the default term
const a = db.prepare(
  `UPDATE obs AS o SET
     dp_min_b2c = round(coalesce(${c}, o.min_b2c - ${T} / coalesce(o.default_term, 12))),
     dp_min_b2b = round(coalesce(${b}, o.min_b2b - ${T} / 1.19 / coalesce(o.default_term, 12))),
     dp_source = 'derived'
   WHERE o.dp_amount IS NOT NULL AND o.min_b2c IS NOT NULL AND (o.dp_source IS NULL OR o.dp_source = 'derived')`,
).run();
// colour options: picker price at the default term, amount + discount of the listed parent
const v = db.prepare(
  `UPDATE obs AS o SET
     dp_min_b2c = round(o.list_price - (SELECT p.dp_amount + coalesce(p.dp_discount, 0) FROM obs p WHERE p.snapshot_id = o.snapshot_id AND p.car_id = o.shown_as)
                  / coalesce((SELECT p.default_term FROM obs p WHERE p.snapshot_id = o.snapshot_id AND p.car_id = o.shown_as), 12)),
     dp_source = 'derived'
   WHERE o.shown_as IS NOT NULL AND o.list_price IS NOT NULL AND (o.dp_source IS NULL OR o.dp_source = 'derived')
     AND EXISTS (SELECT 1 FROM obs p WHERE p.snapshot_id = o.snapshot_id AND p.car_id = o.shown_as AND p.dp_amount IS NOT NULL)`,
).run();
db.exec("COMMIT");
const s = db.prepare("SELECT dp_source, count(*) n FROM obs GROUP BY 1").all();
console.log(`listed: ${a.changes}, colour options: ${v.changes} (${((Date.now() - t0) / 1000).toFixed(1)}s)`, s);
db.close();
