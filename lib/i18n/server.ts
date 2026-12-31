// Server-side i18n: locale from cookie (set by the language switcher), else Accept-Language.
import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, translate, type Locale, type TFunction, type Vars } from "./config.ts";
import { MESSAGES } from "./messages/index.ts";
import { makeFormatters } from "./format.ts";

export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(c)) return c;
  const al = (await headers()).get("accept-language") ?? "";
  const first = al.split(",")[0]?.trim().slice(0, 2).toLowerCase();
  return isLocale(first) ? first : DEFAULT_LOCALE;
}

/** `const { t, fmt, locale } = await getI18n();` in server components / route handlers. */
export async function getI18n() {
  const locale = await getLocale();
  const other = locale === "de" ? MESSAGES.en : MESSAGES.de;
  const t: TFunction = (key: string, vars?: Vars) => translate(MESSAGES[locale], other, key, vars);
  return { locale, t, fmt: makeFormatters(locale) };
}
