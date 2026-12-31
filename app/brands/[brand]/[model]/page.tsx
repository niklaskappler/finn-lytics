import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Pill, Section, brandHref, modelHref } from "@/components/ui";
import PriceHistory from "@/components/explore/PriceHistory";
import { EmptyDb, EventList } from "@/components/explore/bits";
import { one, type SP } from "@/components/explore/params";
import CatalogTree from "@/components/explore/CatalogTree";
import ScopeView, { scopeTab } from "@/components/explore/ScopeView";
import { catalogTree } from "@/lib/queries/catalog";
import { events, groupStats, hasData, latestDay } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function ModelPage({ params, searchParams }: { params: Promise<{ brand: string; model: string }>; searchParams: Promise<SP> }) {
  const p = await params;
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.model")} /><EmptyDb /></div>;
  const brand = decodeURIComponent(p.brand);
  const model = decodeURIComponent(p.model);
  const asOf = latestDay()!;
  const row = groupStats("model", asOf, brand).find((r) => r.model === model);
  if (!row) notFound();
  const tab = scopeTab(one(sp, "tab"));
  const base = modelHref(brand, model);
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

  const tree = tab === "catalogue" ? catalogTree({ brand, model, removed: true, removedDays: 36500 }) : null;
  const catalogue = tree && (
    <Section title={t("explore.md.offers")} subtitle={t("explore.tree.sub")}>
      <div className="rounded-xl border border-border bg-card p-4">
        <CatalogTree models={tree} showBrand={false} expand="all" />
      </div>
    </Section>
  );
  const prices = tab === "prices" && (
    <PriceHistory scope={{ kind: "model", brand, model }} sp={sp} path={base} title={t("explore.ph.titleOf", { s: `${brand} ${model}` })} />
  );
  const activity = tab === "activity" && (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <Section title={t("explore.br.rangeChanges")} subtitle={t("explore.md.rangeChangesSub")} info="config">
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card p-4">
          <EventList events={events({ brand, model, types: ["model_added", "model_removed", "config_added", "config_removed"] }, 150)} empty={t("explore.br.noRangeChanges")} />
        </div>
      </Section>
      <Section title={t("explore.events")} actions={<Link className="text-xs text-accent hover:underline" href={`/changes?brand=${encodeURIComponent(brand)}&model=${encodeURIComponent(model)}`}>{t("explore.all")} →</Link>}>
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card p-4"><EventList events={events({ brand, model }, 150)} /></div>
      </Section>
    </div>
  );

  return (
    <div>
      <PageHeader
        title={<><Link href={brandHref(brand)} className="text-muted hover:text-foreground">{brand}</Link> {model}</>}
        subtitle={<>{t("explore.sc.nConfigs", { n: row.offers })} · {t("explore.nAvailable", { v: fmt.num(row.units) })} · {t("explore.since", { d: fmt.date(row.first_seen?.slice(0, 10)) })}</>}
        actions={row.live ? null : <Pill tone="up">{t("explore.notOffered")}</Pill>}
      />
      <ScopeView scope={{ brand, model }} tab={tab} base={base} params={flat} catalogue={catalogue} catalogueCount={row.offers} prices={prices} activity={activity} />
    </div>
  );
}
