// Human-readable descriptions for rows of the `events` table.
// Shared by explore pages (Agent B), alerts (Agent D) and insights (Agent C).
// Plain TS (strip-types compatible): no enums, no `@/` imports.
// i18n: pass `t` (from getI18n()/useI18n()) to translate; without it texts are German.
import { translate, type TFunction, type Vars } from "./i18n/config.ts";
import exploreMessages from "./i18n/messages/explore.ts";

export type EventTone = "up" | "down" | "neutral" | "accent";

export type EventRow = {
  id?: number;
  ts?: string;
  day?: string;
  type: string;
  car_id?: string | null;
  brand?: string | null;
  model?: string | null;
  field?: string | null;
  old_value?: string | number | null;
  new_value?: string | number | null;
  pct?: number | null;
  details?: string | null;
};

export type EventDescription = { title: string; tone: EventTone; icon: string; detail?: string };

/** German translator over the explore namespace (default when no `t` is passed). */
const deT: TFunction = (key: string, vars?: Vars) => translate(exploreMessages.de, exploreMessages.en, key, vars);

const GROUPS: Record<string, "catalogue" | "price" | "stock" | "other"> = {
  car_added: "catalogue", car_removed: "catalogue", model_added: "catalogue", model_removed: "catalogue",
  config_added: "catalogue", config_removed: "catalogue",
  brand_added: "catalogue", brand_removed: "catalogue", price_change: "price", msrp_change: "price",
  label_change: "other", terms_change: "other", sold_out: "stock", back_in_stock: "stock",
  promo_started: "other", promo_ended: "other",
};

/** Translated label of an event type, e.g. eventTypeLabel("car_added", t) -> "New offer". */
export function eventTypeLabel(type: string, t: TFunction = deT): string {
  return type in GROUPS ? t(`explore.evType.${type}`) : type;
}

/** Event types with German labels (backwards compatible). Use eventTypeLabel(type, t) for other locales. */
export const EVENT_TYPES: { type: string; label: string; group: "catalogue" | "price" | "stock" | "other" }[] =
  Object.entries(GROUPS).map(([type, group]) => ({ type, label: eventTypeLabel(type), group }));

/** German labels by type (backwards compatible). */
export const EVENT_LABEL: Record<string, string> = Object.fromEntries(EVENT_TYPES.map((t) => [t.type, t.label]));

/** Intl tag of the locale `t` belongs to (explore.intl = "de-DE" / "en-GB"). */
const intlOf = (t: TFunction) => {
  const v = t("explore.intl");
  return v === "explore.intl" ? "de-DE" : v;
};
const eurWith = (t: TFunction) => (v: unknown) => {
  if (v == null || v === "" || Number.isNaN(Number(v))) return String(v ?? "–");
  return new Intl.NumberFormat(intlOf(t), { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v));
};
const pctWith = (t: TFunction) => (p: number | null | undefined) =>
  p == null || Number.isNaN(p) ? "" : ` (${p > 0 ? "+" : ""}${p.toLocaleString(intlOf(t), { maximumFractionDigits: 1 })} %)`;

/** 'min_b2c' -> 'ab-Preis brutto' / 'from-price gross', 'b2b_12' -> '12 Mon. netto' / '12 mo. net' */
export function fieldLabel(field: string | null | undefined, t: TFunction = deT): string {
  if (!field) return t("explore.field.price");
  if (field === "min_b2c") return t("explore.field.minGross");
  if (field === "min_b2b") return t("explore.field.minNet");
  if (field === "dp_min_b2c") return t("explore.field.dpPrice");
  if (field === "msrp") return t("explore.field.msrp");
  const m = /^(b2c|b2b)_(\d+)(_old)?$/.exec(field);
  if (m) {
    const base = t(m[1] === "b2c" ? "explore.field.termGross" : "explore.field.termNet", { term: m[2] });
    return m[3] ? `${base} ${t("explore.field.strikeSuffix")}` : base;
  }
  return field;
}

function subject(e: EventRow): string {
  return [e.brand, e.model].filter(Boolean).join(" ") || e.car_id || "";
}

function parseDetails(e: EventRow): Record<string, unknown> | null {
  if (!e.details) return null;
  try {
    const v = JSON.parse(e.details);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Title/detail/tone/icon for an event row. Pass `t` for the UI locale (default German). */
export function describeEvent(e: EventRow, t: TFunction = deT): EventDescription {
  const s = subject(e);
  const d = parseDetails(e);
  const pct = e.pct == null ? null : Number(e.pct);
  const eur = eurWith(t);
  const pctTxt = pctWith(t);
  const relistedGroup = d?.new_ever === false || (d && !("new_ever" in d) && d.relisted);
  switch (e.type) {
    case "car_added":
      return { title: t(d?.relisted ? "explore.ev.carRelisted" : "explore.ev.carAdded", { s }), tone: "accent", icon: "+" };
    case "car_removed":
      return { title: t("explore.ev.carRemoved", { s }), tone: "neutral", icon: "−" };
    case "model_added":
      return relistedGroup
        ? { title: t("explore.ev.modelRelisted", { s }), tone: "accent", icon: "+" }
        : { title: t("explore.ev.modelAdded", { s }), tone: "accent", icon: "★" };
    case "model_removed":
      return { title: t("explore.ev.modelRemoved", { s }), tone: "neutral", icon: "✕" };
    case "config_added":
    case "config_removed": {
      const cs = `${s}${d?.label ? ` · ${d.label}` : ""}`;
      if (e.type === "config_removed") return { title: t("explore.ev.configRemoved", { s: cs }), tone: "neutral", icon: "✕" };
      return relistedGroup
        ? { title: t("explore.ev.configRelisted", { s: cs }), tone: "accent", icon: "+" }
        : { title: t("explore.ev.configAdded", { s: cs }), tone: "accent", icon: "★" };
    }
    case "brand_added":
      return relistedGroup
        ? { title: t("explore.ev.brandRelisted", { s: e.brand ?? s }), tone: "accent", icon: "+" }
        : { title: t("explore.ev.brandAdded", { s: e.brand ?? s }), tone: "accent", icon: "★" };
    case "brand_removed":
      return { title: t("explore.ev.brandRemoved", { s: e.brand ?? s }), tone: "neutral", icon: "✕" };
    case "price_change": {
      const changes = (d?.changes ?? {}) as Record<string, [number, number]>;
      const keys = Object.keys(changes).filter((k) => k.startsWith("b2c_"));
      const detail = keys.length
        ? keys.map((k) => `${t("explore.ev.termShort", { term: k.slice(4) })}: ${eur(changes[k][0])} → ${eur(changes[k][1])}`).join(" · ")
        : d?.reason === "terms" ? t("explore.ev.priceByTerms") : undefined;
      if (Number(e.old_value) === Number(e.new_value) || pct === 0) {
        return { title: t("explore.ev.termPricesChanged", { s }), tone: "neutral", icon: "≈", detail };
      }
      const up = pct != null ? pct > 0 : Number(e.new_value) > Number(e.old_value);
      return {
        title: `${s}: ${fieldLabel(e.field, t)} ${eur(e.old_value)} → ${eur(e.new_value)}${pctTxt(pct)}`,
        tone: up ? "up" : "down",
        icon: up ? "▲" : "▼",
        detail,
      };
    }
    case "msrp_change": {
      const up = pct != null ? pct > 0 : Number(e.new_value) > Number(e.old_value);
      return { title: `${s}: ${t("explore.field.msrp")} ${eur(e.old_value)} → ${eur(e.new_value)}${pctTxt(pct)}`, tone: up ? "up" : "down", icon: up ? "△" : "▽" };
    }
    case "label_change":
      return { title: t("explore.ev.labelChange", { s, from: e.old_value || "–", to: e.new_value || "–" }), tone: "neutral", icon: "◆" };
    case "terms_change":
      return { title: t("explore.ev.termsChange", { s, from: e.old_value || "–", to: e.new_value || "–" }), tone: "neutral", icon: "◷" };
    case "sold_out":
      return { title: t("explore.ev.soldOut", { s }), tone: "up", icon: "○" };
    case "back_in_stock":
      return { title: e.new_value ? t("explore.ev.backInStockN", { s, n: e.new_value }) : t("explore.ev.backInStock", { s }), tone: "down", icon: "●" };
    case "promo_started":
    case "promo_ended": {
      const started = e.type === "promo_started";
      const name = e.field ?? (started ? e.new_value : e.old_value) ?? "?";
      const n = d?.n_cars != null ? ` ${t("explore.ev.promoOffers", { n: Number(d.n_cars) })}` : "";
      return {
        title: `${t(started ? "explore.ev.promoStarted" : "explore.ev.promoEnded", { name })}${s ? `: ${s}` : ""}${n}`,
        tone: started ? "accent" : "neutral",
        icon: "%",
      };
    }
    default:
      return { title: `${e.type}: ${s}`, tone: "neutral", icon: "·" };
  }
}
