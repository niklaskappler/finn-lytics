// Catalogue tree: brand › model › configuration (= FINN card) › colour (uid).
//
// FINN gives every colour its own uid and shows one card per configuration; the card's other
// colours are its color_list. cars.config_id (lowest uid of the card, see lib/ingest) is that
// card. Cards of the same trim differ in interior, packages, wheels, features, terms or nothing
// visible at all; `diffs` lists what sets a card apart from the other cards of its trim.
import { all } from "../db.ts";
import { latestCompleteSnapshot, latestSnapshot, shiftDay } from "./explore.ts";

export type Variant = {
  car_id: string; slug: string | null; color: string | null; color_hex: string | null; picture: string | null;
  interior: string | null; packages: string[];
  price: number | null; price_net: number | null; msrp: number | null; availability: number | null;
  /** price with down payment (finn.com headline) and whether it is reconstructed */
  dp: DpInfo | null;
  available_from: string | null; lead_days: number | null; label: string | null;
  shown_as: string | null; live: boolean; first_seen: string; last_seen: string;
};
export type DpInfo = { price: number; derived: boolean; amount: number | null; discount: number | null };
export type BaseModel = {
  key: string; config_id: string;
  /** what distinguishes this card from other cards of the same trim (interior, packages, wheels …) */
  diffs: string[]; trim: string | null; equipment_line: string | null; model_year: string | null;
  fuel: string | null; power: number | null; gearshift: string | null;
  price: number | null; msrp: number | null; offers: number; live: number; units: number;
  dp: DpInfo | null;
  first_seen: string; variants: Variant[];
};
export type ModelNode = {
  brand: string; model: string; cartype: string | null; fuels: string[];
  price: number | null; fromTrim: string | null; msrp: number | null; dp: DpInfo | null;
  offers: number; live: number; units: number; bases: BaseModel[];
};

export type CatalogFilter = {
  brand?: string; model?: string; fuel?: string; q?: string; cartype?: string; label?: string;
  /** only offers with units available */
  avail?: boolean;
  /** include offers that are no longer listed (gone within `removedDays`, default 90) */
  removed?: boolean; removedDays?: number;
};

type Row = {
  car_id: string; slug: string | null; brand: string; model: string; trim_name: string | null; equipment_line: string | null;
  model_year: string | null; fuel: string | null; power: number | null; gearshift: string | null; cartype: string | null;
  color: string | null; color_hex: string | null; interior_color: string | null; picture: string | null; attrs_json: string | null;
  first_seen: string; last_seen: string; live: number;
  min_b2c: number | null; min_b2b: number | null; msrp: number | null; availability: number | null;
  available_from: string | null; lead_days: number | null; label: string | null; shown_as: string | null;
  config_id: string | null;
  dp_min_b2c: number | null; dp_source: string | null; dp_amount: number | null; dp_discount: number | null;
};
/** cheapest down-payment price of a set; derived if the cheapest one is */
const minDp = (xs: (DpInfo | null)[]): DpInfo | null =>
  xs.reduce<DpInfo | null>((a, x) => (x && (!a || x.price < a.price) ? x : a), null);

// feature codes (equipment_schemas) -> readable German labels
const FEATURE: Record<string, string> = {
  hitch: "Anhängerkupplung", glass_roof: "Panoramaglasdach", sunroof: "Schiebedach", heated_seats: "Sitzheizung",
  adaptive_cruise_control: "Abstandstempomat", automatic_parking: "Parkassistent", head_up_display: "Head-up-Display",
  heated_steering_wheel: "Lenkradheizung", camera_360: "360°-Kamera", rear_camera: "Rückfahrkamera",
  keyless: "Keyless", ventilated_seats: "Sitzbelüftung", massage_seats: "Massagesitze", led_headlights: "LED-Scheinwerfer",
  matrix_led: "Matrix-LED", premium_sound: "Premium-Sound", leather_seats: "Ledersitze", four_wheel_drive: "Allrad",
  electric_seats: "elektr. Sitze", wireless_charging: "Induktives Laden", navigation: "Navi",
};
const feature = (c: string) => FEATURE[c] ?? c.replace(/_/g, " ");

type Extra = { packages: string[]; tire: string | null; schemas: string[]; terms: string | null };
function extraOf(attrs: string | null): Extra {
  const e: Extra = { packages: [], tire: null, schemas: [], terms: null };
  if (!attrs) return e;
  try {
    const a = JSON.parse(attrs) as Record<string, unknown>;
    e.packages = packagesOf(attrs);
    if (a.tire_size_inches != null) e.tire = String(a.tire_size_inches);
    if (Array.isArray(a.equipment_schemas)) e.schemas = a.equipment_schemas.map(String);
    if (Array.isArray(a.available_terms)) e.terms = a.available_terms.map(String).join("/");
  } catch {
    /* ignore */
  }
  return e;
}

function packagesOf(attrs: string | null): string[] {
  if (!attrs) return [];
  try {
    const a = JSON.parse(attrs) as { packages?: unknown; equipment_packages?: unknown; has_hitch?: unknown };
    if (Array.isArray(a.packages)) return a.packages.map(String);
    if (a.equipment_packages && typeof a.equipment_packages === "object") return Object.keys(a.equipment_packages);
    if (a.has_hitch === "true" || a.has_hitch === true) return ["Anhängerkupplung"];
  } catch {
    /* ignore */
  }
  return [];
}

const minOf = (xs: (number | null)[]) => {
  let m: number | null = null;
  for (const x of xs) if (x !== null && x !== undefined && (m === null || x < m)) m = x;
  return m;
};

export function catalogTree(f: CatalogFilter = {}): ModelNode[] {
  const snap = latestCompleteSnapshot() ?? latestSnapshot();
  if (!snap) return [];
  const w: string[] = ["c.brand IS NOT NULL"];
  const p: unknown[] = [];
  if (f.brand) { w.push("c.brand = ?"); p.push(f.brand); }
  if (f.model) { w.push("c.model = ?"); p.push(f.model); }
  if (f.fuel) { w.push("c.fuel = ?"); p.push(f.fuel); }
  if (f.cartype) { w.push("c.cartype = ?"); p.push(f.cartype); }
  if (f.label) { w.push("o.label = ?"); p.push(f.label); }
  if (f.avail) w.push("o.availability > 0");
  if (f.q) {
    // a number also matches the prices: ab-price, finn.com price (with down payment), net price
    const n = /^\d{2,5}$/.test(f.q.trim()) ? Number(f.q.trim()) : null;
    w.push(`((c.brand || ' ' || c.model || ' ' || coalesce(c.trim_name,'') || ' ' || coalesce(c.equipment_line,'') || ' ' || coalesce(c.color,'') || ' ' || c.car_id || ' ' || coalesce(c.slug,'')) LIKE ?${n !== null ? " OR o.min_b2c = ? OR o.dp_min_b2c = ? OR o.min_b2b = ?" : ""})`);
    p.push(`%${f.q}%`);
    if (n !== null) p.push(n, n, n);
  }
  if (f.removed) {
    w.push("c.last_seen >= ?");
    p.push(shiftDay(snap.ts.slice(0, 10), -(f.removedDays ?? 90)));
  } else {
    w.push("c.last_seen >= ?");
    p.push(snap.ts);
  }
  const rows = all<Row>(
    `SELECT c.car_id, c.slug, c.brand, c.model, c.trim_name, c.equipment_line, c.model_year, c.fuel, c.power, c.gearshift,
            c.cartype, c.color, c.color_hex, c.interior_color, c.picture, c.attrs_json, c.first_seen, c.last_seen, c.config_id,
            (c.last_seen >= ?) live,
            o.min_b2c, o.min_b2b, o.msrp, o.availability, o.available_from, o.lead_days, o.label, o.shown_as,
            o.dp_min_b2c, o.dp_source, o.dp_amount, o.dp_discount
       FROM cars c
       LEFT JOIN snapshots s ON s.ts = c.last_seen
       LEFT JOIN obs o ON o.snapshot_id = s.id AND o.car_id = c.car_id
      WHERE ${w.join(" AND ")}`,
    snap.ts, ...p,
  );

  const models = new Map<string, { node: ModelNode; bases: Map<string, BaseModel> }>();
  const cardExtra = new Map<BaseModel, Extra & { interior: string | null; trimKey: string }>();
  for (const r of rows) {
    const mk = `${r.brand}\u0001${r.model}`;
    let m = models.get(mk);
    if (!m) {
      m = {
        node: { brand: r.brand, model: r.model, cartype: r.cartype, fuels: [], price: null, fromTrim: null, msrp: null, dp: null, offers: 0, live: 0, units: 0, bases: [] },
        bases: new Map(),
      };
      models.set(mk, m);
    }
    const trimKey = [r.trim_name, r.equipment_line, r.model_year, r.fuel, r.power].map((x) => x ?? "").join("\u0001");
    const bk = r.config_id ?? r.car_id;
    let b = m.bases.get(bk);
    if (!b) {
      b = {
        key: bk, config_id: bk, diffs: [], trim: r.trim_name, equipment_line: r.equipment_line, model_year: r.model_year, fuel: r.fuel,
        power: r.power, gearshift: r.gearshift, price: null, msrp: null, dp: null, offers: 0, live: 0, units: 0,
        first_seen: r.first_seen, variants: [],
      };
      m.bases.set(bk, b);
      cardExtra.set(b, { ...extraOf(r.attrs_json), interior: r.interior_color, trimKey });
    }
    const live = !!r.live;
    b.variants.push({
      car_id: r.car_id, slug: r.slug, color: r.color, color_hex: r.color_hex, picture: r.picture,
      interior: r.interior_color, packages: packagesOf(r.attrs_json),
      price: r.min_b2c, price_net: r.min_b2b, msrp: r.msrp, availability: r.availability,
      dp: r.dp_min_b2c != null ? { price: r.dp_min_b2c, derived: r.dp_source !== "api", amount: r.dp_amount, discount: r.dp_discount } : null,
      available_from: r.available_from, lead_days: r.lead_days, label: r.label,
      shown_as: r.shown_as, live, first_seen: r.first_seen, last_seen: r.last_seen,
    });
    if (r.first_seen < b.first_seen) b.first_seen = r.first_seen;
  }

  const out: ModelNode[] = [];
  for (const { node, bases } of models.values()) {
    // what sets each card apart from the other cards of the same trim
    const byTrim = new Map<string, BaseModel[]>();
    for (const b of bases.values()) {
      const k = cardExtra.get(b)!.trimKey;
      byTrim.set(k, [...(byTrim.get(k) ?? []), b]);
    }
    for (const cards of byTrim.values()) {
      if (cards.length < 2) continue;
      const ex = cards.map((b) => cardExtra.get(b)!);
      const differs = (f: (e: (typeof ex)[number]) => string) => new Set(ex.map(f)).size > 1;
      const allFeatures = new Set(ex.flatMap((e) => e.schemas));
      cards.forEach((b, i) => {
        const e = ex[i];
        const d: string[] = [];
        if (differs((x) => (x.interior ?? "").toLowerCase()) && e.interior) d.push(e.interior);
        if (differs((x) => [...x.packages].sort().join("|"))) for (const p of e.packages) d.push(`+ ${p}`);
        if (differs((x) => x.tire ?? "") && e.tire) d.push(`${e.tire}″`);
        for (const f of allFeatures) {
          const n = ex.filter((x) => x.schemas.includes(f)).length;
          if (n === ex.length) continue; // all cards have it
          // tow hitch is often also a package; avoid listing it twice
          if (f === "hitch" && e.packages.some((p) => /anh[äa]nger/i.test(p))) continue;
          if (e.schemas.includes(f)) d.push(`+ ${feature(f)}`);
        }
        if (differs((x) => x.terms ?? "") && e.terms) d.push(`${e.terms} Mon.`);
        b.diffs = d;
      });
    }
    for (const b of bases.values()) {
      const lv = b.variants.filter((v) => v.live);
      const src = lv.length ? lv : b.variants;
      b.offers = b.variants.length;
      b.live = lv.length;
      b.units = lv.reduce((a, v) => a + (v.availability ?? 0), 0);
      b.price = minOf(src.map((v) => v.price));
      b.dp = minDp(src.map((v) => v.dp));
      b.msrp = minOf(src.map((v) => v.msrp));
      // listed first, then cheapest; within equal price by colour
      b.variants.sort((x, y) => Number(y.live) - Number(x.live) || (x.price ?? 1e9) - (y.price ?? 1e9) || String(x.color).localeCompare(String(y.color)));
      node.bases.push(b);
    }
    node.bases.sort((x, y) => Number(y.live > 0) - Number(x.live > 0) || (x.price ?? 1e9) - (y.price ?? 1e9));
    const lb = node.bases.filter((b) => b.live > 0);
    const src = lb.length ? lb : node.bases;
    node.offers = node.bases.reduce((a, b) => a + b.offers, 0);
    node.live = node.bases.reduce((a, b) => a + b.live, 0);
    node.units = node.bases.reduce((a, b) => a + b.units, 0);
    node.price = minOf(src.map((b) => b.price));
    node.dp = minDp(src.map((b) => b.dp));
    node.msrp = minOf(src.map((b) => b.msrp));
    node.fromTrim = src.find((b) => b.price === node.price)?.trim ?? null;
    node.fuels = [...new Set(node.bases.map((b) => b.fuel).filter((x): x is string => !!x))].sort();
    out.push(node);
  }
  out.sort((a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model, undefined, { numeric: true }));
  return out;
}

/** fuels present in the current catalogue (filter options) */
export function catalogFuels(): string[] {
  return all<{ fuel: string }>("SELECT DISTINCT fuel FROM cars WHERE fuel IS NOT NULL ORDER BY fuel").map((r) => r.fuel);
}
