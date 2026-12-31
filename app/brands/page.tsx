import { Grid, PageHeader, Section, Stat, brandHref } from "@/components/ui";
import HeroChart from "@/components/HeroChart";
import GroupTable from "@/components/explore/GroupTable";
import { EmptyDb, ShareBars } from "@/components/explore/bits";
import { brandDayCounts, events, groupStats, hasData, insertGaps, latestDay, shiftDay } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

// Brands overview. Flow: KPI strip → main visual (range per brand over time) with market shares
// beside it → full comparison table.
export default async function BrandsPage() {
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.br.title")} /><EmptyDb /></div>;
  const asOf = latestDay()!;
  const rows = groupStats("brand", asOf);
  const live = rows.filter((r) => r.live);
  const configs = live.reduce((a, r) => a + r.offers, 0);
  const units = live.reduce((a, r) => a + (r.units ?? 0), 0);
  const d90 = shiftDay(asOf, -90);
  const added = events({ types: ["brand_added"], from: d90 }, 100);
  const removed = events({ types: ["brand_removed"], from: d90 }, 100);
  const nModels = live.reduce((a, r) => a + r.models, 0);
  const top3 = live.slice(0, 3).reduce((a, r) => a + r.offers, 0);

  // per day for the top 7 brands (+ other), card colours (comparable over time)
  const OTHER = "__other";
  const top = live.slice(0, 7).map((r) => r.brand);
  const byDay = new Map<string, { n: Record<string, unknown>; u: Record<string, unknown> }>();
  for (const c of brandDayCounts()) {
    const r = byDay.get(c.day) ?? { n: { day: c.day }, u: { day: c.day } };
    const k = top.includes(c.brand) ? c.brand : OTHER;
    r.n[k] = ((r.n[k] as number) ?? 0) + c.n;
    r.u[k] = ((r.u[k] as number) ?? 0) + (c.u ?? 0);
    byDay.set(c.day, r);
  }
  const keys = [...top, OTHER];
  const series = keys.map((k, i) => ({ key: k, label: k === OTHER ? t("explore.other") : k, type: "bar" as const, stack: "b", slot: i + 1 }));
  const nRows = insertGaps([...byDay.values()].map((r) => r.n), "day", keys);
  const uRows = insertGaps([...byDay.values()].map((r) => r.u), "day", keys);

  return (
    <div className="space-y-8">
      <PageHeader title={t("explore.br.title")} subtitle={t("explore.br.subtitle", { n: live.length, d: fmt.date(asOf) })} />
      <Grid cols={5}>
        <Stat label={t("explore.br.k.brands")} value={fmt.num(live.length)} hint={t("explore.br.k.brandsHint", { a: added.length, r: removed.length })} />
        <Stat label={t("explore.models")} value={fmt.num(nModels)} hint={t("explore.br.k.modelsHint")} />
        <Stat label={t("explore.sc.configs")} info="config" value={fmt.num(configs)} hint={t("explore.br.k.configsHint2")} />
        <Stat label={t("explore.ov.unitsAvail")} info="availability" value={fmt.num(units)} hint={t("explore.sc.unitsAll")} />
        <Stat label={t("explore.br.k.top3")} value={fmt.pct(configs ? (top3 / configs) * 100 : null, false)} hint={live.slice(0, 3).map((r) => r.brand).join(", ")} />
      </Grid>

      <HeroChart
        title={t("explore.br.offersOverTime")}
        metrics={[
          { key: "n", label: t("explore.sc.configs"), value: fmt.num(configs), caption: t("explore.br.top7"), data: nRows, series },
          { key: "u", label: t("explore.sc.m.stock"), value: fmt.num(units), caption: t("explore.br.top7"), data: uRows, series, note: t("explore.ov.unitsSub") },
        ]}
        aside={
          <div>
            <h2 className="text-sm font-semibold">{t("explore.br.shareOffers")}</h2>
            <p className="mb-3 text-xs text-muted">{t("explore.br.shareSub")}</p>
            <ShareBars rows={live.map((r) => ({ label: r.brand, value: r.offers, href: brandHref(r.brand) }))} max={14} />
          </div>
        }
      />

      <Section title={t("explore.br.brands")} subtitle={t("explore.br.brandsSub")}>
        <div className="rounded-xl border border-border bg-card p-4">
          <GroupTable rows={rows} kind="brand" asOf={asOf} />
        </div>
      </Section>
    </div>
  );
}
