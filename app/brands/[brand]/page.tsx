import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Pill, Section, brandHref } from "@/components/ui";
import CatalogTree from "@/components/explore/CatalogTree";
import ScopeView, { scopeTab } from "@/components/explore/ScopeView";
import { catalogTree } from "@/lib/queries/catalog";
import PriceHistory from "@/components/explore/PriceHistory";
import { EmptyDb, EventList } from "@/components/explore/bits";
import { one, type SP } from "@/components/explore/params";
import { events, groupStats, hasData, latestDay } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function BrandPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: Promise<SP> }) {
  const { brand: raw } = await params;
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.brand")} /><EmptyDb /></div>;
  const brand = decodeURIComponent(raw);
  const asOf = latestDay()!;
  const brandRow = groupStats("brand", asOf).find((r) => r.brand === brand);
  if (!brandRow) notFound();
  const tab = scopeTab(one(sp, "tab"));
  const base = brandHref(brand);
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

  // only the open tab's heavy parts are loaded
  const tree = tab === "catalogue" ? catalogTree({ brand, removed: true }) : null;
  const catalogue = tree && (
    <Section title={t("explore.models")} subtitle={t("explore.tree.sub")}>
      <div className="rounded-xl border border-border bg-card p-4">
        <CatalogTree models={tree} showBrand={false} expand={tree.length <= 2 ? "models" : "none"} />
      </div>
    </Section>
  );
  const prices = tab === "prices" && (
    <PriceHistory scope={{ kind: "brand", brand }} sp={sp} path={base} title={t("explore.ph.titleOf", { s: brand })} />
  );
  const activity = tab === "activity" && (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <Section title={t("explore.br.rangeChanges")} subtitle={t("explore.br.rangeChangesSub")} info="config">
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card p-4">
          <EventList events={events({ brand, types: ["brand_added", "brand_removed", "model_added", "model_removed", "config_added", "config_removed"] }, 150)} empty={t("explore.br.noRangeChanges")} />
        </div>
      </Section>
      <Section title={t("explore.ov.latestEvents")} actions={<Link className="text-xs text-accent hover:underline" href={`/changes?brand=${encodeURIComponent(brand)}`}>{t("explore.all")} →</Link>}>
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-border bg-card p-4"><EventList events={events({ brand }, 150)} /></div>
      </Section>
    </div>
  );

  return (
    <div>
      <PageHeader
        title={brand}
        subtitle={<>{t("explore.sc.nModels", { n: brandRow.models })} · {t("explore.sc.nConfigs", { n: brandRow.offers })} · {t("explore.since", { d: fmt.date(brandRow.first_seen?.slice(0, 10)) })}</>}
        actions={brandRow.live ? null : <Pill tone="up">{t("explore.notOffered")}</Pill>}
      />
      <ScopeView scope={{ brand }} tab={tab} base={base} params={flat} catalogue={catalogue} catalogueCount={brandRow.models} prices={prices} activity={activity} />
    </div>
  );
}
