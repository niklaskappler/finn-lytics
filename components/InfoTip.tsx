"use client";
// ⓘ next to a metric: hover/focus shows the glossary explanation, link opens /glossary#id.
import Link from "next/link";
import { useI18n } from "@/lib/i18n/client";
import { glossaryText } from "@/lib/i18n/glossary";

export default function InfoTip({ id, align = "left" }: { id: string; align?: "left" | "right" }) {
  const { locale, t } = useI18n();
  const g = glossaryText(id, locale);
  if (!g) return null;
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={`${g.term}: ${g.short}`}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-border text-[10px] font-semibold leading-none text-muted hover:border-accent hover:text-accent focus:border-accent focus:text-accent focus:outline-none"
      >
        i
      </button>
      <span
        role="tooltip"
        className={`hidden absolute top-full z-30 w-72 pt-1.5 max-w-[calc(100vw-2rem)] group-focus-within:block group-hover:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        <span className="block rounded-lg border border-border bg-card p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-foreground shadow-lg">
          <span className="mb-1 block font-semibold">{g.term}</span>
          <span className="block text-muted">{g.short}</span>
          {g.formula && <span className="mt-2 block"><span className="font-medium">{t("glossary.formula")}: </span>{g.formula}</span>}
          <Link href={`/glossary#${id}`} className="mt-2 block text-accent hover:underline">{t("common.more")} →</Link>
        </span>
      </span>
    </span>
  );
}
