// Table of brands or models with current stats (server component).
import Link from "next/link";
import { Pill, Table } from "@/components/ui";
import { ChangeTxt } from "@/components/explore/PriceHistory";
import { brandHref, modelHref } from "@/components/ui";
import { daysBetween, type GroupStatRow } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export default async function GroupTable({ rows, kind, asOf }: { rows: GroupStatRow[]; kind: "brand" | "model"; asOf: string }) {
  const { t, fmt } = await getI18n();
  return (
    <Table
      rows={rows}
      empty={t("explore.noEntries")}
      columns={[
        {
          key: "key", label: kind === "brand" ? t("explore.brand") : t("explore.model"),
          render: (r) => (
            <Link href={kind === "brand" ? brandHref(r.brand) : modelHref(r.brand, r.model!)} className="font-medium text-accent hover:underline">{r.key}</Link>
          ),
        },
        {
          key: "status", label: t("explore.status"),
          render: (r) => !r.live ? <Pill tone="up">{t("explore.removedOn", { d: fmt.date(r.last_seen?.slice(0, 10)) })}</Pill>
            : r.first_seen && daysBetween(r.first_seen, asOf) <= 30 ? <Pill tone="accent">{t("explore.new")}</Pill> : null,
        },
        { key: "offers", label: t("explore.sc.configs"), info: "config", align: "right", render: (r) => fmt.num(r.offers) },
        ...(kind === "brand" ? [{ key: "models", label: t("explore.models"), align: "right" as const, render: (r: GroupStatRow) => fmt.num(r.models) }] : []),
        { key: "units", label: t("explore.available"), align: "right", info: "availability", render: (r) => fmt.num(r.units) },
        { key: "min_price", label: t("explore.gt.minPrice"), align: "right", info: "ab_price", render: (r) => fmt.eur(r.min_price) },
        { key: "avg_price", label: t("explore.gt.avgPrice"), align: "right", info: "mix_effect", render: (r) => fmt.eur(r.avg_price) },
        { key: "chg30", label: t("explore.gt.chg30"), align: "right", info: "like_for_like_index", render: (r) => <ChangeTxt v={r.chg30} /> },
        { key: "out30", label: t("explore.gt.out30"), align: "right", info: "units_out", render: (r) => fmt.num(r.out30) },
        { key: "first_seen", label: t("explore.firstSeen"), align: "right", render: (r) => <span className="text-xs">{fmt.date(r.first_seen?.slice(0, 10))}</span> },
      ]}
    />
  );
}
