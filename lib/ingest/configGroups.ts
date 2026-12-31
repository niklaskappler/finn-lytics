// FINN card (configuration) for offers that were never seen with a color_list (history before
// colour data, old file formats): offers with identical configuration attributes, packages and
// interior form one card. If a card with exactly these attributes is known from colour data, the
// offer joins it; otherwise the card id is the lowest uid of the attribute cluster.
// Strip-types compatible.
import type { DatabaseSync } from "node:sqlite";

function packages(attrs: string | null): string {
  if (!attrs) return "";
  try {
    const a = JSON.parse(attrs) as { packages?: unknown; equipment_packages?: unknown; has_hitch?: unknown };
    let p: string[] = [];
    if (Array.isArray(a.packages)) p = a.packages.map(String);
    else if (a.equipment_packages && typeof a.equipment_packages === "object") p = Object.keys(a.equipment_packages);
    else if (a.has_hitch === "true" || a.has_hitch === true) p = ["Anhängerkupplung"];
    return p.sort().join("|");
  } catch {
    return "";
  }
}

type Row = {
  car_id: string; config_id: string | null; brand: string | null; model: string | null; trim_name: string | null;
  equipment_line: string | null; model_year: string | null; fuel: string | null; power: number | null;
  interior_color: string | null; attrs_json: string | null;
};

function extras(attrs: string | null): string {
  if (!attrs) return "";
  try {
    const a = JSON.parse(attrs) as { tire_size_inches?: unknown; equipment_schemas?: unknown };
    const sch = Array.isArray(a.equipment_schemas) ? a.equipment_schemas.map(String).sort().join(",") : "";
    return `${a.tire_size_inches ?? ""}|${sch}`;
  } catch {
    return "";
  }
}

// interior, packages, wheels and feature list are what distinguishes FINN cards of one base model
const keyOf = (r: Row) =>
  [r.brand, r.model, r.trim_name, r.equipment_line, r.model_year, r.fuel, r.power, (r.interior_color ?? "").toLowerCase(),
    packages(r.attrs_json), extras(r.attrs_json)]
    .map((x) => x ?? "").join("\u0001");

/** Assign config_id to cars that have none. Returns the number of cars updated. */
export function assignFallbackConfigs(db: DatabaseSync): number {
  const todo = db.prepare("SELECT count(*) n FROM cars WHERE config_id IS NULL").get() as { n: number };
  if (!todo.n) return 0;
  const rows = db.prepare(
    `SELECT car_id, config_id, brand, model, trim_name, equipment_line, model_year, fuel, power, interior_color, attrs_json FROM cars`,
  ).all() as Row[];
  // known cards per attribute key (most members wins)
  const known = new Map<string, Map<string, number>>();
  const loose = new Map<string, string[]>();
  for (const r of rows) {
    const k = keyOf(r);
    if (r.config_id) {
      const m = known.get(k) ?? new Map<string, number>();
      m.set(r.config_id, (m.get(r.config_id) ?? 0) + 1);
      known.set(k, m);
    } else {
      const l = loose.get(k) ?? [];
      l.push(r.car_id);
      loose.set(k, l);
    }
  }
  const upd = db.prepare("UPDATE cars SET config_id = ? WHERE car_id = ?");
  let n = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [k, ids] of loose) {
      const m = known.get(k);
      let gid: string;
      if (m) gid = [...m.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0][0];
      else {
        const nums = ids.map(Number).filter(Number.isFinite);
        gid = nums.length === ids.length ? String(Math.min(...nums)) : [...ids].sort()[0];
      }
      for (const id of ids) n += Number(upd.run(gid, id).changes);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return n;
}
