// Formatting helpers (German locale, EUR).
const eur0 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur2 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const num = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

export const fmtEur = (v: unknown, digits: 0 | 2 = 0) =>
  v == null || Number.isNaN(Number(v)) ? "–" : (digits ? eur2 : eur0).format(Number(v));
export const fmtNum = (v: unknown) => (v == null || Number.isNaN(Number(v)) ? "–" : num.format(Number(v)));
export const fmtPct = (v: unknown, signed = true) => {
  if (v == null || Number.isNaN(Number(v))) return "–";
  const n = Number(v);
  return `${signed && n > 0 ? "+" : ""}${num.format(n)} %`;
};
/** 'YYYY-MM-DD' or 'YYYY-MM-DD HH:00' -> '17.12.2026' / '17.12.2026 12:00' */
export const fmtDate = (v: unknown) => {
  if (!v) return "–";
  const s = String(v);
  const [d, t] = s.split(/[ T]/);
  const [y, m, dd] = d.split("-");
  return `${dd}.${m}.${y}${t ? " " + t.slice(0, 5) : ""}`;
};
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
