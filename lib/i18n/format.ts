// Locale-aware formatters. Use `fmt` from getI18n() (server) or useI18n() (client).
import { INTL, type Locale } from "./config.ts";

export function makeFormatters(locale: Locale) {
  const tag = INTL[locale];
  const eur0 = new Intl.NumberFormat(tag, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const eur2 = new Intl.NumberFormat(tag, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num1 = new Intl.NumberFormat(tag, { maximumFractionDigits: 1 });
  const bad = (v: unknown) => v == null || v === "" || Number.isNaN(Number(v));
  return {
    locale,
    eur: (v: unknown, digits: 0 | 2 = 0) => (bad(v) ? "–" : (digits ? eur2 : eur0).format(Number(v))),
    num: (v: unknown, maxDigits = 1) =>
      bad(v) ? "–" : maxDigits === 1 ? num1.format(Number(v)) : new Intl.NumberFormat(tag, { maximumFractionDigits: maxDigits }).format(Number(v)),
    pct: (v: unknown, signed = true) => {
      if (bad(v)) return "–";
      const n = Number(v);
      return `${signed && n > 0 ? "+" : ""}${num1.format(n)} %`;
    },
    /** 'YYYY-MM-DD[ HH:MM]' -> de '17.12.2026 12:00' / en '17/12/2026 12:00' */
    date: (v: unknown, short = false) => {
      if (!v) return "–";
      const [d, t] = String(v).split(/[ T]/);
      const [y, m, dd] = d.split("-");
      if (!m) return String(v);
      const yy = short ? y.slice(2) : y;
      const s = locale === "de" ? `${dd}.${m}.${yy}` : `${dd}/${m}/${yy}`;
      return t ? `${s} ${t.slice(0, 5)}` : s;
    },
  };
}
export type Formatters = ReturnType<typeof makeFormatters>;
