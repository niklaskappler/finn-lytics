// Map one raw FINN result record to `cars` / `obs` rows. Strip-types compatible.

type Rec = Record<string, any>;

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}
function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}
function boolInt(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (v === true || v === "true" || v === 1) return 1;
  if (v === false || v === "false" || v === 0) return 0;
  return null;
}

const DAY_MS = 86_400_000;
function dayNum(day: string): number {
  return Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY_MS;
}

// keys never stored in attrs_json (heavy or stored elsewhere)
const HEAVY = new Set([
  "pictures", "picture", "color_list", "availability_by_term", "closed_features_list",
  "related_configs", "price", "downpayment_prices", "brand", "equipment", "residual_values",
  "depreciation", "imagin_studio_url", "efficiency_image", "energy_class_file", "delivery_options",
  "states_stock", "available_states", "config", "recurrent_payment_method_list",
  "single_payment_method_list", "product_group", "product_label", "availability", "available_from",
  "available_to", "available_from_deviation_in_weeks", "product_desktop_sorting",
  "product_stock_total", "product_stock_webflow", "product_stock_preorder", "gross_capitalized_cost",
  "equipment_delimiter", "seo_canonical_product_id", "product_path", "indexable", "description",
]);

/**
 * Stable key of a configuration: FINN's numeric `uid` (= config_id). The textual `id`
 * ("tesla-model3-44954-stealthgrey") is only a slug: it changes when FINN renames a colour or
 * model, so it must not be used as identity. Falls back to the slug for records without uid.
 */
export function carKey(r: Rec): string {
  const u = num(r.uid ?? r.config_id);
  return u !== null ? String(u) : String(r.id);
}

/**
 * FINN card (configuration) per car_id: all uids of one color_list form one card; its id is the
 * lowest uid (new colours get higher uids, so the id is stable while the shown colour changes).
 */
export function colorGroups(results: Rec[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of results) {
    if (!r || typeof r !== "object") continue;
    const keys = new Set<string>([carKey(r)]);
    if (Array.isArray(r.color_list)) for (const c of r.color_list as Rec[]) if (c && typeof c === "object") keys.add(carKey({ uid: c.uid, id: c.car_id }));
    const nums = [...keys].map(Number).filter(Number.isFinite);
    const gid = nums.length === keys.size ? String(Math.min(...nums)) : [...keys].sort()[0];
    for (const k of keys) out.set(k, gid);
  }
  return out;
}

/** cheapest entry of a color_list `pricing` array */
function minPricing(v: unknown): number | null {
  if (!Array.isArray(v)) return num(v);
  let m: number | null = null;
  for (const x of v) {
    const n = num(x);
    if (n !== null) m = m === null ? n : Math.min(m, n);
  }
  return m;
}

/** the record's own entry in its color_list (FINN lists the shown colour there, too) */
function selfColor(r: Rec): Rec | null {
  if (!Array.isArray(r.color_list)) return null;
  const u = num(r.uid ?? r.config_id);
  return r.color_list.find((c: Rec) => c && (num(c.uid) === u || c.car_id === r.id)) ?? null;
}

export type CarRow = {
  car_id: string;
  slug: string;
  uid: number | null; brand: string | null; model: string | null; trim_name: string | null;
  equipment_line: string | null; model_year: string | null; cartype: string | null;
  fuel: string | null; gearshift: string | null; power: number | null; engine: string | null;
  ev_range: string | null; consumption: number | null; co2: number | null; seats: string | null;
  doors: string | null; drive: string | null; color: string | null; color_hex: string | null;
  interior_color: string | null; is_refurbished: number | null; picture: string | null;
  attrs_json: string;
};

export function toCarRow(r: Rec): CarRow {
  const attrs: Rec = {};
  for (const k of Object.keys(r)) {
    if (HEAVY.has(k)) continue;
    const v = r[k];
    if (v === null || v === undefined) continue;
    if (typeof v === "object") {
      const s = JSON.stringify(v);
      if (s.length > 400) continue;
    } else if (typeof v === "string" && v.length > 400) continue;
    attrs[k] = v;
  }
  const lbl = r.product_label && typeof r.product_label === "object" ? str(r.product_label.label) : null;
  if (lbl) attrs.label = lbl;
  // package names always kept (the full object can exceed the size limit above)
  if (r.equipment_packages && typeof r.equipment_packages === "object" && !Array.isArray(r.equipment_packages)) {
    const names = Object.keys(r.equipment_packages).filter(Boolean);
    if (names.length) attrs.packages = names;
  }
  const color = r.color && typeof r.color === "object" ? r.color : null;
  const icolor = r.interior_color && typeof r.interior_color === "object" ? r.interior_color : null;
  const brand = r.brand && typeof r.brand === "object" ? str(r.brand.id) : str(r.brand);
  return {
    car_id: carKey(r),
    slug: String(r.id),
    uid: num(r.uid ?? r.config_id),
    brand,
    model: str(r.model),
    trim_name: str(r.trim_name),
    equipment_line: str(r.equipment_line),
    model_year: str(r.model_year),
    cartype: str(r.cartype),
    fuel: str(r.fuel),
    gearshift: str(r.gearshift),
    power: num(r.power),
    engine: str(r.engine),
    ev_range: str(r.ev_range),
    consumption: num(r.consumption),
    co2: num(r.co2emission),
    seats: str(r.seats),
    doors: str(r.doors),
    drive: str(r.config_drive),
    color: color ? str(color.specific) ?? str(color.id) : str(r.color),
    color_hex: color ? str(color.color_hex) : null,
    interior_color: icolor ? str(icolor.specific) ?? str(icolor.id) : str(r.interior_color),
    is_refurbished: boolInt(r.is_refurbished),
    picture: r.picture && typeof r.picture === "object" ? str(r.picture.url) : str(r.picture),
    attrs_json: JSON.stringify(attrs),
  };
}

export type ObsRow = {
  car_id: string;
  availability: number | null;
  available_from: string | null;
  lead_days: number | null;
  msrp: number | null;
  min_b2c: number | null; min_b2b: number | null;
  b2c_6: number | null; b2c_12: number | null; b2c_18: number | null; b2c_24: number | null;
  b2b_6: number | null; b2b_12: number | null; b2b_18: number | null; b2b_24: number | null;
  prices_json: string | null;
  terms: string | null;
  extra_km_price: number | null;
  km_json: string | null;
  dp_amount: number | null; dp_discount: number | null;
  /** prices with down payment (what finn.com shows as "ab … €"): cheapest term, private / business */
  dp_min_b2c: number | null; dp_min_b2b: number | null;
  /** downpayment_prices.available_price_list as delivered */
  dp_prices_json: string | null;
  /** 'api' = from downpayment_prices, 'derived' = reconstructed (price − (amount + discount) / term) */
  dp_source: "api" | "derived" | null;
  default_term: number | null;
  label: string | null;
  groups: string | null;
  /** price shown in the colour picker (color_list.pricing); present for listed offers and colour variants */
  list_price: number | null;
  /** car_id of the listed offer this one is only a colour option of (NULL = listed itself) */
  shown_as: string | null;
};

const PRICE_KEY = /^b2[bc]_\d+(?:_old)?$/;
const VAT = 1.19;

/**
 * Prices with down payment. FINN spreads (down payment + discount) evenly over the term:
 * dp price = price − (amount + discount) / months (business: net of VAT). Verified against
 * downpayment_prices.available_price_list on all 1,858 prices of the Dec 2026 files (±1 € rounding).
 * The delivered list is used when present; otherwise the value is reconstructed and marked 'derived'.
 */
export function dpPrices(dp: Rec, termPrices: Record<string, number>, termSet: Set<number> | null) {
  const list: Rec = dp.available_price_list && typeof dp.available_price_list === "object" ? dp.available_price_list : {};
  let c: number | null = null, b: number | null = null, has = false;
  const kept: Rec = {};
  for (const k of Object.keys(list)) {
    const v = num(list[k]);
    if (v === null || !PRICE_KEY.test(k)) continue;
    kept[k] = v;
    has = true;
    const m = TERM_KEY.exec(k);
    if (!m || (termSet && !termSet.has(Number(m[2])))) continue;
    if (m[1] === "b2c") c = c === null ? v : Math.min(c, v);
    else b = b === null ? v : Math.min(b, v);
  }
  if (has && (c !== null || b !== null)) return { dp_min_b2c: c, dp_min_b2b: b, dp_prices_json: JSON.stringify(kept), dp_source: "api" as const };
  const amt = num(dp.downpayment_fixed_amount);
  if (amt === null) return { dp_min_b2c: null, dp_min_b2b: null, dp_prices_json: null, dp_source: null };
  const total = amt + (num(dp.downpayment_discount_fixed) ?? 0);
  const derived = derivedDp(termPrices, total);
  return { ...derived, dp_prices_json: null, dp_source: derived.dp_min_b2c !== null || derived.dp_min_b2b !== null ? ("derived" as const) : null };
}

/** reconstruct the cheapest down-payment price from term prices {b2c_12: 724, …} and amount + discount */
export function derivedDp(termPrices: Record<string, number | null | undefined>, total: number) {
  let c: number | null = null, b: number | null = null;
  for (const [k, v] of Object.entries(termPrices)) {
    const m = TERM_KEY.exec(k);
    if (!m || v == null) continue;
    const months = Number(m[2]);
    if (!months) continue;
    if (m[1] === "b2c") { const x = Math.round(v - total / months); c = c === null ? x : Math.min(c, x); }
    else { const x = Math.round(v - total / VAT / months); b = b === null ? x : Math.min(b, x); }
  }
  return { dp_min_b2c: c, dp_min_b2b: b };
}
const TERM_KEY = /^(b2[bc])_(\d+)$/;
const KM_KEY = /^extra_\d+(?:_old)?$/;

/**
 * Term prices: the `price` object's b2c_N / b2b_N keys. Older files (2025) sometimes still
 * carry prices for terms that are no longer bookable; when `available_terms` is present
 * only those terms count for the term columns and min_b2c/min_b2b. prices_json keeps all keys.
 */
export function toObsRow(r: Rec, snapshotDay: string): ObsRow {
  const p: Rec = r.price && typeof r.price === "object" ? r.price : {};
  const terms: number[] = Array.isArray(r.available_terms)
    ? r.available_terms.map((t: unknown) => Number(t)).filter((t: number) => Number.isFinite(t))
    : [];
  const termSet = terms.length ? new Set(terms) : null;
  const prices: Rec = {};
  let hasPrices = false;
  const tp: Record<string, number> = {};
  let minC: number | null = null;
  let minB: number | null = null;
  // price.available_price_list = bookable prices; for promotions (Frühbucher, voucher) price.b2c_N can
  // still hold the pre-promotion price, which then shows up there as b2c_N_old. The list wins.
  const apl: Rec = p.available_price_list && typeof p.available_price_list === "object" ? p.available_price_list : {};
  const src: Rec = { ...p, ...apl };
  for (const k of Object.keys(src)) {
    if (!PRICE_KEY.test(k)) continue;
    const v = num(src[k]);
    if (v === null) continue;
    prices[k] = v;
    hasPrices = true;
    const m = TERM_KEY.exec(k);
    if (!m) continue;
    if (termSet && !termSet.has(Number(m[2]))) continue;
    tp[k] = v;
    if (m[1] === "b2c") minC = minC === null ? v : Math.min(minC, v);
    else minB = minB === null ? v : Math.min(minB, v);
  }
  const km: Rec = {};
  let hasKm = false;
  for (const k of Object.keys(p)) {
    if (KM_KEY.test(k)) {
      const v = num(p[k]);
      if (v !== null) {
        km[k] = v;
        hasKm = true;
      }
    }
  }
  const dp: Rec = r.downpayment_prices && typeof r.downpayment_prices === "object" ? r.downpayment_prices : {};
  const af = typeof r.available_from === "string" && r.available_from.length >= 10 ? r.available_from.slice(0, 10) : null;
  let lead: number | null = null;
  if (af && /^\d{4}-\d{2}-\d{2}$/.test(af)) lead = Math.round(dayNum(af) - dayNum(snapshotDay));
  const lbl = r.product_label && typeof r.product_label === "object" ? str(r.product_label.label) : null;
  const groups = Array.isArray(r.product_group)
    ? r.product_group.map((g: unknown) => String(g).trim()).filter((g: string) => g !== "")
    : [];
  return {
    car_id: carKey(r),
    availability: num(r.availability),
    available_from: af,
    lead_days: lead,
    msrp: num(p.msrp),
    min_b2c: minC,
    min_b2b: minB,
    b2c_6: tp.b2c_6 ?? null, b2c_12: tp.b2c_12 ?? null, b2c_18: tp.b2c_18 ?? null, b2c_24: tp.b2c_24 ?? null,
    b2b_6: tp.b2b_6 ?? null, b2b_12: tp.b2b_12 ?? null, b2b_18: tp.b2b_18 ?? null, b2b_24: tp.b2b_24 ?? null,
    prices_json: hasPrices ? JSON.stringify(prices) : null,
    terms: terms.length ? [...terms].sort((a, b) => a - b).join(",") : null,
    extra_km_price: num(p.extra_km_price),
    km_json: hasKm ? JSON.stringify(km) : null,
    dp_amount: num(dp.downpayment_fixed_amount),
    dp_discount: num(dp.downpayment_discount_fixed),
    ...dpPrices(dp, tp, termSet),
    default_term: num(r.default_term),
    label: lbl,
    groups: groups.length ? groups.join(",") : null,
    list_price: minPricing(selfColor(r)?.pricing),
    shown_as: null,
  };
}

/**
 * Colour variants: FINN shows one card per configuration family; the other colours exist only
 * as `color_list` entries of that card (each with its own uid, stock, availability date and
 * price). They are orderable offers, so they get their own cars/obs rows, flagged via shown_as.
 * Attributes other than colour/picture are copied from the listed parent.
 */
export function variantRows(r: Rec, parent: CarRow, snapshotDay: string): { car: CarRow; obs: ObsRow }[] {
  if (!Array.isArray(r.color_list)) return [];
  const out: { car: CarRow; obs: ObsRow }[] = [];
  let pAttrs: Rec = {};
  try {
    pAttrs = JSON.parse(parent.attrs_json);
  } catch {
    pAttrs = {};
  }
  const dpo: Rec = r.downpayment_prices && typeof r.downpayment_prices === "object" ? r.downpayment_prices : {};
  const dpAmt = num(dpo.downpayment_fixed_amount);
  const dpTotal = dpAmt === null ? null : dpAmt + (num(dpo.downpayment_discount_fixed) ?? 0);
  const defTerm = num(r.default_term) ?? 12;
  for (const c of r.color_list as Rec[]) {
    if (!c || typeof c !== "object") continue;
    const key = carKey({ uid: c.uid, id: c.car_id });
    if (key === parent.car_id || (c.uid === undefined && c.car_id === undefined)) continue;
    const slug = c.car_id !== undefined && c.car_id !== null ? String(c.car_id) : key;
    const color = str(c.color_specific) ?? str(c.id);
    const af = typeof c.availability_date === "string" && c.availability_date.length >= 10 ? c.availability_date.slice(0, 10) : null;
    const lead = af && /^\d{4}-\d{2}-\d{2}$/.test(af) ? Math.round(dayNum(af) - dayNum(snapshotDay)) : null;
    const price = minPricing(c.pricing);
    const attrs: Rec = { ...pAttrs, id: slug, uid: num(c.uid), color: { id: str(c.id), color_hex: str(c.color_hex), specific: color }, variant_of: parent.slug };
    delete attrs.label;
    out.push({
      car: {
        ...parent,
        car_id: key, slug, uid: num(c.uid), color, color_hex: str(c.color_hex),
        picture: str(c.picture_front_url) ?? parent.picture, attrs_json: JSON.stringify(attrs),
      },
      obs: {
        car_id: key, availability: num(c.availability), available_from: af, lead_days: lead,
        msrp: null, min_b2c: price, min_b2b: null,
        b2c_6: null, b2c_12: null, b2c_18: null, b2c_24: null, b2b_6: null, b2b_12: null, b2b_18: null, b2b_24: null,
        prices_json: null, terms: null, extra_km_price: null, km_json: null, dp_amount: null, dp_discount: null,
        // colour options only carry the picker price (default term): down-payment price is always reconstructed
        ...(price !== null && dpTotal !== null
          ? { ...derivedDp({ [`b2c_${defTerm}`]: price }, dpTotal), dp_min_b2b: null, dp_prices_json: null, dp_source: "derived" as const }
          : { dp_min_b2c: null, dp_min_b2b: null, dp_prices_json: null, dp_source: null }),
        default_term: null, label: null, groups: null, list_price: price, shown_as: parent.car_id,
      },
    });
  }
  return out;
}
