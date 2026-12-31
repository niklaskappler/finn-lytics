"use client";
// The second price: what finn.com shows as "ab … €" = price WITH down payment (amount + discount
// spread over the term). Our ab-price is without down payment. "≈" = reconstructed by formula,
// not delivered in the raw data. Hover explains both.
import { useI18n } from "@/lib/i18n/client";

export type Dp = { price: number; derived: boolean; amount: number | null; discount: number | null };

export default function DpPrice({ dp, className = "", compact = false }: { dp: Dp | null | undefined; className?: string; compact?: boolean }) {
  const { t, fmt } = useI18n();
  if (!dp) return null;
  const amount = dp.amount != null ? fmt.eur(dp.amount) : "–";
  const tip = [
    t("explore.dp.tip", { a: amount }) + (dp.discount ? " " + t("explore.dp.tipDiscount", { d: fmt.eur(dp.discount) }) : ""),
    t("explore.dp.tipOurs"),
    dp.derived ? t("explore.dp.tipDerived") : t("explore.dp.tipApi"),
  ].join("\n");
  return (
    <span title={tip} className={`cursor-help whitespace-nowrap text-xs font-normal text-muted underline decoration-dotted underline-offset-2 ${className}`}>
      {compact ? "" : `${t("explore.dp.label")} `}{dp.derived ? "≈ " : ""}{fmt.eur(dp.price)}
    </span>
  );
}
