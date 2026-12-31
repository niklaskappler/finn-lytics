"use client";
// Locale-aware pieces of components/ui.tsx (re-exported from there).
import { useI18n } from "@/lib/i18n/client";

/** Colored percent change: price down = green (good for customer), up = red. */
export function Delta({ pct, invert = false }: { pct: number | null | undefined; invert?: boolean }) {
  const { fmt } = useI18n();
  if (pct == null || Number.isNaN(pct)) return <span className="text-muted">–</span>;
  if (Math.abs(pct) < 0.05) return <span className="text-muted">±0 %</span>;
  const good = invert ? pct > 0 : pct < 0;
  return <span className={`tabular ${good ? "text-down" : "text-up"}`}>{fmt.pct(pct)}</span>;
}

export function StatDelta({ delta, goodWhenNegative }: { delta: number; goodWhenNegative: boolean }) {
  const { fmt } = useI18n();
  const good = goodWhenNegative ? delta < 0 : delta > 0;
  return <span className={good ? "text-down" : "text-up"}>{delta > 0 ? "▲" : "▼"} {fmt.num(Math.abs(delta))} %</span>;
}

export function EmptyText({ text }: { text?: string }) {
  const { t } = useI18n();
  return <>{text ?? t("common.empty")}</>;
}
