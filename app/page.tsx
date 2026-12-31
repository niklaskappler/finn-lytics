import Link from "next/link";
import { Grid, InfoTip, PageHeader, Section, Stat, brandHref, modelHref } from "@/components/ui";
import HeroChart from "@/components/HeroChart";
import { EmptyDb, EventList } from "@/components/explore/bits";
import { MoversCompact } from "@/components/explore/Movers";
import type { SP } from "@/components/explore/params";
import {
  catalogueSeries, eventCount, events, hasData, insertGaps, kpisForDay, latestCompleteSnapshot, latestDay, latestSnapshot,
  medianPriceForDay, priceIndex, shiftDay, snapshotKpis, snapshotMedian,
} from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const pct = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || b === 0 ? null : ((a - b) / b) * 100);

export default async function Overview({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.ov.title")} /><EmptyDb /></div>;
  const day = latestDay()!;
  const snap = latestSnapshot()!;
  const csnap = latestCompleteSnapshot() ?? snap;
  const k = snapshotKpis(csnap.id)!;
  const med = snapshotMedian(csnap.id);
  const d7 = shiftDay(day, -7);
  const k7 = kpisForDay(d7);
  const med7 = medianPriceForDay(d7);
  const has7 = (k7?.offers ?? 0) > 0;

  const ageH = (Date.now() - Date.parse(snap.ts.replace(" ", "T"))) / 3600000;
  const fresh = ageH < 2 ? { txt: t("explore.ov.fresh"), cls: "text-down" }
    : ageH < 24 ? { txt: t("explore.ov.hoursAgo", { h: Math.round(ageH) }), cls: "text-muted" }
    : { txt: t("explore.ov.daysAgo", { n: Math.round(ageH / 24) }), cls: "text-up" };

  const cat = catalogueSeries();
  const catRows = insertGaps(cat, "day", ["offers", "units", "models", "total"]);
  const idx = insertGaps(priceIndex({ kind: "market" }, "b2c_12"), "day", ["idx"]);

  const fresh7 = events({ types: ["brand_added", "model_added"], from: d7, newOnly: true }, 50);
  const newConfigs = events({ types: ["config_added"], from: d7, newOnly: true }, 400);
  const idxNow = idx.length ? (idx[idx.length - 1].idx as number | null) : null;
  const idx30 = (([...idx].reverse().find((r) => String(r.day) <= shiftDay(day, -30))?.idx) as number | null | undefined) ?? null;
  const d90 = shiftDay(day, -90);
  const spark = (key: string) => catRows.filter((r) => String(r.day) > d90).map((r) => (r[key] as number | null) ?? null);
  const idxSpark = idx.filter((r) => String(r.day) > d90).map((r) => (r.idx as number | null) ?? null);
  const addTypes = ["config_added", "model_added", "brand_added"];
  const relisted = eventCount({ types: addTypes, from: d7 }) - eventCount({ types: addTypes, from: d7, newOnly: true });
  const feed = events({}, 40);
  const vs7 = has7 ? t("explore.ov.vs7") : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("explore.ov.title")}
        subtitle={<>
          {t("explore.ov.lastSnapshot", { d: fmt.date(snap.ts) })} <span className={fresh.cls}>({fresh.txt})</span>
          {snap.complete ? "" : ` · ${t("explore.ov.incomplete", { pct: fmt.num((snap.coverage ?? 0) * 100), d: fmt.date(csnap.ts) })}`}
        </>}
      />
      <div className="space-y-8">
      <Grid cols={5}>
        <Stat label={t("explore.ov.liveOffers")} info="config" value={fmt.num(k.offers)} delta={has7 ? pct(k.offers, k7!.offers) : null} deltaGoodWhenNegative={false} hint={t("explore.ov.inColours", { n: fmt.num(k.colours) })} spark={spark("offers")} />
        <Stat label={t("explore.ov.brandsModels")} value={`${fmt.num(k.brands)} / ${fmt.num(k.models)}`} hint={has7 ? t("explore.ov.ago7", { v: `${k7!.brands} / ${k7!.models}` }) : undefined} spark={spark("models")} />
        <Stat label={t("explore.ov.unitsAvail")} info="availability" value={fmt.num(k.units)} delta={has7 ? pct(k.units_cmp, k7!.units) : null} deltaGoodWhenNegative={false} hint={vs7} spark={spark("units")} />
        <Stat label={t("explore.ov.medianPrice")} info="ab_price" value={fmt.eur(med)} delta={has7 ? pct(med, med7) : null} hint={has7 ? t("explore.ov.vs7gross") : t("explore.ov.grossMonth")} />
        <Stat label={t("explore.ov.index")} info="like_for_like_index" value={idxNow != null ? fmt.num(idxNow) : "–"} delta={idx30 != null && idxNow != null ? pct(idxNow, idx30) : null} hint={t("explore.ov.indexHint30")} spark={idxSpark} />
      </Grid>

      <HeroChart
        metrics={[
          { key: "offers", label: t("explore.ov.m.range"), value: fmt.num(k.offers), delta: has7 ? pct(k.offers, k7!.offers) : null, caption: t("explore.ov.m.rangeCap"), data: catRows,
            series: [{ key: "offers", label: t("explore.sc.configs"), step: true, slot: 1 }, { key: "total", label: t("explore.ov.apiTotal"), step: true, slot: 2, dashed: true }], note: t("explore.ov.catSizeSub") },
          { key: "units", label: t("explore.sc.m.stock"), value: fmt.num(k.units), delta: has7 ? pct(k.units_cmp, k7!.units) : null, caption: t("explore.ov.m.stockCap"), data: catRows,
            series: [{ key: "units", label: t("explore.sc.unitsCmp"), type: "area", step: true, slot: 3 }], note: t("explore.ov.unitsSub") },
          { key: "idx", label: t("explore.ov.m.index"), value: idxNow != null ? fmt.num(idxNow) : "–", delta: idx30 != null && idxNow != null ? pct(idxNow, idx30) : null, deltaGoodWhenNegative: true, caption: t("explore.ov.indexHint30"), data: idx,
            series: [{ key: "idx", label: t("explore.index"), step: true, slot: 7 }], note: t("explore.ov.indexSub") },
          { key: "models", label: t("explore.models"), value: fmt.num(k.models), caption: t("explore.ov.modelsSub"), data: catRows,
            series: [{ key: "models", label: t("explore.models"), step: true, slot: 4 }] },
        ]}
        aside={
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">{t("explore.ov.new7")}<InfoTip id="relisting" /></h2>
              <Link className="text-xs text-accent hover:underline" href={`/changes?type=brand_added,model_added,config_added&from=${d7}&new=1`}>{t("explore.all")} →</Link>
            </div>
            <p className="mb-3 text-xs text-muted">{t("explore.ov.new7Sub", { b: fresh7.filter((e) => e.type === "brand_added").length, m: fresh7.filter((e) => e.type === "model_added").length, o: newConfigs.length, r: relisted })}</p>
            {fresh7.length ? (
              <ul className="mb-4 space-y-1.5 text-sm">
                {fresh7.slice(0, 8).map((e) => (
                  <li key={e.id} className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <span className="mr-1.5 text-accent">★</span>
                      {e.type === "brand_added" ? <Link className="font-medium hover:underline" href={brandHref(e.brand!)}>{t("explore.ov.brandX", { b: e.brand! })}</Link>
                        : <Link className="hover:underline" href={modelHref(e.brand!, e.model!)}>{e.brand} {e.model}</Link>}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{fmt.date(e.day)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mb-4 text-sm text-muted">{t("explore.ov.noNewBrands")}</p>}
            <div className="mb-1 text-xs font-medium text-muted">{t("explore.ov.newConfigs", { n: newConfigs.length })}</div>
            <EventList events={newConfigs.slice(0, 8)} empty={t("explore.ov.noNewOffers")} />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <MoversCompact sp={sp} path="/" />
        </div>
        <Section title={t("explore.ov.latestEvents")} actions={<Link className="text-xs text-accent hover:underline" href="/changes">{t("explore.ov.changeLog")} →</Link>}>
          <div className="max-h-[560px] overflow-auto rounded-xl border border-border bg-card p-4"><EventList events={feed} /></div>
        </Section>
      </div>
      </div>
    </div>
  );
}
