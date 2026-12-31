// i18n configuration shared by server and client.
export const LOCALES = ["de", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "de";
export const LOCALE_COOKIE = "lang";
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);

/** Intl locale tag per UI locale. */
export const INTL: Record<Locale, string> = { de: "de-DE", en: "en-GB" };

export type Vars = Record<string, string | number | null | undefined>;
export type Messages = Record<string, string>;
/** One namespace file: same keys in both languages. */
export type NamespaceMessages = { de: Messages; en: Messages };

/**
 * Look up `key` and interpolate `{name}` placeholders. Plural helper: "{n} offer|{n} offers"
 * picks the first form when vars.n === 1. Missing keys fall back to the other locale, then the key.
 */
export function translate(messages: Messages, fallback: Messages, key: string, vars?: Vars): string {
  let s = messages[key] ?? fallback[key] ?? key;
  if (s.includes("|") && vars && "n" in vars) {
    const [one, many] = s.split("|");
    s = Number(vars.n) === 1 ? one : many;
  }
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
  return s;
}
export type TFunction = (key: string, vars?: Vars) => string;
