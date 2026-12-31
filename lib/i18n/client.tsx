"use client";
// Client-side i18n: <I18nProvider> is mounted in app/layout.tsx; use `useI18n()` in client components.
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { DEFAULT_LOCALE, translate, type Locale, type Messages, type TFunction, type Vars } from "./config";
import { makeFormatters } from "./format";
import { MESSAGES } from "./messages";

const Ctx = createContext<Locale>(DEFAULT_LOCALE);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <Ctx.Provider value={locale}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const locale = useContext(Ctx);
  return useMemo(() => {
    const msgs: Messages = MESSAGES[locale];
    const other: Messages = locale === "de" ? MESSAGES.en : MESSAGES.de;
    const t: TFunction = (key: string, vars?: Vars) => translate(msgs, other, key, vars);
    return { locale, t, fmt: makeFormatters(locale) };
  }, [locale]);
}
