import Link from "next/link";
import TimeChart from "@/components/TimeChart";
import { Card, Grid, PageHeader, Pill, Stat, Table, brandHref, carHref, modelHref, Thumb } from "@/components/ui";
import { ColorDot, EmptyDb, Field, FilterBar, Segmented, Select, inputCls } from "@/components/explore/bits";
import { ChangeTxt } from "@/components/explore/PriceHistory";
import { hrefWith, one, type SP } from "@/components/explore/params";
import { brandList, hasData, modelList } from "@/lib/queries/explore";
import { archiveKpis, delistedBrands, delistedCars, delistedModels, delistingsPerWeek, exitKind, type DelistedCar, type DelistedModel, type ExitKind } from "@/lib/queries/archive";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
const LIMIT = 500;
const PERIODS = ["30", "90", "365", "all"] as const;

export default async function ArchivePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.archive.title")} /><EmptyDb /></div>;

  const view = one(sp, "view") === "cars" ? "cars" : "models";
  const brand = one(sp, "brand");
  const model = one(sp, "model");
  const q = one(sp, "q");
  const period = (PERIODS as readonly string[]).includes(one(sp, "period") ?? "") ? one(sp, "period")! : "all";
  const days = period === "all" ? undefined : Number(period);
  const exit = (["last_unit", "with_stock", "unknown"] as const).find((e) => e === one(sp, "exit"));
  const sort = one(sp, "sort") ?? "gone";
  const dir = one(sp, "dir") === "asc" ? "asc" : "desc";

  const cars = delistedCars({ brand, model, q, days, exit, sort, dir });
  const models = delistedModels({ brand, q, days });
  const brands = delistedBrands();
  const k = archiveKpis(cars, models, brands.length);
  const weekly = delistingsPerWeek(brand);

  const exitPill = (e: ExitKind) =>
    e === "last_unit" ? <Pill tone="down">{t("explore.archive.exit.last_unit")}</Pill>
      : e === "with_stock" ? <Pill tone="accent">{t("explore.archive.exit.with_stock")}</Pill>
      : <Pill>{t("explore.archive.exit.unknown")}</Pill>;
  const sortHead = (key: string, label: string) => {
    const active = sort === key;
    const next = active && dir === "desc" ? "asc" : "desc";
    return <Link href={hrefWith("/archive", sp, { sort: key, dir: active ? next : "desc" })} className={active ? "text-foreground" : "hover:text-foreground"}>{label}{active ? (dir === "asc" ? " ↑" : " ↓") : ""}</Link>;
  };
  const dateOf = (ts: string | null) => fmt.date(ts?.slice(0, 10));

  const carCols = [
    { key: "car", label: sortHead("brand", t("explore.cars.brandModel")), render: (r: DelistedCar) => (
      <div className="flex min-w-56 items-center gap-2">
      <Link href={carHref(r.car_id, r.brand, r.model)} className="shrink-0"><Thumb src={r.picture} alt={`${r.brand} ${r.model} ${r.color ?? ""}`} /></Link>
      <div>
        <Link href={brandHref(r.brand)} className="font-medium hover:underline">{r.brand}</Link>{" "}
        <Link href={modelHref(r.brand, r.model)} className="hover:underline">{r.model}</Link>
        <div className="text-xs text-muted"><ColorDot hex={r.color_hex} />{[r.trim_name, r.equipment_line, r.color].filter(Boolean).join(" · ")}</div>
        <div className="font-mono text-[11px] text-muted">uid {r.car_id}</div>
      </div>
      </div>
    ) },
    { key: "period", label: sortHead("gone", t("explore.archive.listed")), render: (r: DelistedCar) => (
      <span className="whitespace-nowrap text-xs">{dateOf(r.first_seen)} – {dateOf(r.last_seen)}
        <div className="text-muted">{t("explore.archive.daysListed", { n: r.days_listed })}{r.days_observed < r.days_listed * 0.7 ? ` · ${t("explore.archive.daysSeen", { n: r.days_observed })}` : ""}</div>
      </span>
    ) },
    { key: "len", label: sortHead("listed", t("explore.archive.duration")), align: "right" as const, info: "lifetime", render: (r: DelistedCar) => fmt.num(r.days_listed) },
    { key: "price", label: sortHead("price", t("explore.archive.lastPrice")), align: "right" as const, info: "ab_price", render: (r: DelistedCar) => (
      <span className="whitespace-nowrap">{fmt.eur(r.last_price)}<div className="text-xs text-muted">{t("explore.archive.startPrice", { v: fmt.eur(r.first_price) })}</div></span>
    ) },
    { key: "chg", label: sortHead("chg", t("explore.archive.priceChg")), align: "right" as const, render: (r: DelistedCar) => (
      <span><ChangeTxt v={r.price_chg_pct} /><div className="text-xs text-muted">{fmt.eur(r.min_price)} – {fmt.eur(r.max_price)}</div></span>
    ) },
    { key: "pc", label: t("explore.archive.priceChanges"), align: "right" as const, render: (r: DelistedCar) => fmt.num(r.n_price_changes) },
    { key: "peak", label: sortHead("peak", t("explore.archive.peakAvail")), align: "right" as const, info: "availability", render: (r: DelistedCar) => fmt.num(r.peak_avail) },
    { key: "out", label: sortHead("units", t("explore.archive.unitsOut")), align: "right" as const, info: "units_out", render: (r: DelistedCar) => fmt.num(r.units_out) },
    { key: "exit", label: t("explore.archive.exit.label"), render: (r: DelistedCar) => (
      <span className="whitespace-nowrap">{exitPill(exitKind(r.last_avail))}
        <div className="text-xs text-muted">{t("explore.archive.lastAvail", { v: fmt.num(r.last_avail) })}{r.offline_count > 1 ? ` · ${t("explore.archive.offlineTimes", { n: r.offline_count })}` : ""}</div>
      </span>
    ) },
    { key: "go", label: "", render: (r: DelistedCar) => <Link href={carHref(r.car_id, r.brand, r.model)} className="text-accent hover:underline">{t("explore.details")}</Link> },
  ];
  const modelCols = [
    { key: "m", label: t("explore.model"), render: (r: DelistedModel) => (
      <div className="min-w-40">
        <Link href={brandHref(r.brand)} className="font-medium hover:underline">{r.brand}</Link>{" "}
        <Link href={modelHref(r.brand, r.model)} className="hover:underline">{r.model}</Link>
        <div className="text-xs text-muted">{r.fuels?.split(",").join(" · ")}</div>
      </div>
    ) },
    { key: "p", label: t("explore.archive.listed"), render: (r: DelistedModel) => (
      <span className="whitespace-nowrap text-xs">{dateOf(r.first_seen)} – {dateOf(r.last_seen)}<div className="text-muted">{t("explore.archive.daysListed", { n: r.days_listed })}</div></span>
    ) },
    { key: "variants", label: t("explore.archive.variants"), align: "right" as const, render: (r: DelistedModel) => fmt.num(r.variants) },
    { key: "peak_offers", label: t("explore.archive.peakOffers"), align: "right" as const, render: (r: DelistedModel) => fmt.num(r.peak_offers) },
    { key: "peak_units", label: t("explore.archive.peakAvail"), align: "right" as const, info: "availability", render: (r: DelistedModel) => fmt.num(r.peak_units) },
    { key: "units_out", label: t("explore.archive.unitsOut"), align: "right" as const, info: "units_out", render: (r: DelistedModel) => fmt.num(r.units_out) },
    { key: "range", label: t("explore.archive.priceRange"), align: "right" as const, info: "ab_price", render: (r: DelistedModel) => <span className="whitespace-nowrap">{fmt.eur(r.min_price)} – {fmt.eur(r.max_price)}</span> },
    { key: "last", label: t("explore.archive.lastAvgPrice"), align: "right" as const, render: (r: DelistedModel) => fmt.eur(r.last_avg_price) },
    { key: "go", label: "", render: (r: DelistedModel) => <Link href={hrefWith("/archive", sp, { view: "cars", brand: r.brand, model: r.model })} className="text-accent hover:underline">{t("explore.archive.showOffers")}</Link> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title={t("explore.archive.title")} subtitle={t("explore.archive.subtitle")} />
      <Grid cols={4}>
        <Stat label={t("explore.archive.kpi.cars")} value={fmt.num(k.cars)} hint={t("explore.archive.kpi.cars30", { v: fmt.num(k.cars30) })} />
        <Stat label={t("explore.archive.kpi.models")} value={fmt.num(k.models)} hint={t("explore.archive.kpi.models90", { v: fmt.num(k.models90), b: fmt.num(k.brands) })} />
        <Stat label={t("explore.archive.kpi.lifetime")} info="lifetime" value={k.median_days == null ? "–" : t("explore.archive.daysListed", { n: k.median_days })} hint={t("explore.archive.kpi.lifetimeHint")} />
        <Stat label={t("explore.archive.kpi.lastUnit")} value={fmt.pct(k.share_last_unit, false)} hint={t("explore.archive.kpi.relisted", { v: fmt.pct(k.share_relisted_before, false) })} info="relisting" />
      </Grid>

      <Card title={t("explore.archive.weekly")} subtitle={t("explore.archive.weeklySub")}>
        <TimeChart
          data={weekly}
          series={[
            { key: "cars", label: t("explore.archive.weeklyCars"), type: "bar", slot: 1 },
            { key: "models", label: t("explore.archive.weeklyModels"), type: "bar", slot: 3 },
          ]}
          height={220}
          defaultRange="1y"
        />
      </Card>

      {brands.length > 0 && !brand && (
        <Card title={t("explore.archive.brands")}>
          <div className="flex flex-wrap gap-2 text-sm">
            {brands.map((b) => (
              <Link key={b.brand} href={brandHref(b.brand)} className="rounded-md border border-border px-2 py-1 hover:bg-background">
                <span className="font-medium">{b.brand}</span>{" "}
                <span className="text-xs text-muted">{t("explore.archive.brandLine", { m: b.models, v: b.variants, a: dateOf(b.first_seen), b: dateOf(b.last_seen) })}</span>
              </Link>
            ))}
          </div>
        </Card>
      )}

      <FilterBar action="/archive">
        <input type="hidden" name="view" value={view} />
        <Field label={t("explore.brand")}><Select name="brand" value={brand} options={brandList()} /></Field>
        <Field label={t("explore.model")}><Select name="model" value={model} options={modelList(brand)} /></Field>
        <Field label={t("explore.archive.goneWithin")}>
          <Select name="period" value={period === "all" ? undefined : period} placeholder={t("explore.archive.period.all")} options={PERIODS.filter((p) => p !== "all").map((p) => ({ value: p, label: t(`explore.archive.period.${p}`) }))} />
        </Field>
        <Field label={t("explore.archive.exit.label")}>
          <Select name="exit" value={exit} options={(["last_unit", "with_stock", "unknown"] as const).map((e) => ({ value: e, label: t(`explore.archive.exit.${e}`) }))} />
        </Field>
        <Field label={t("explore.filter.search")}><input name="q" defaultValue={q} placeholder={t("explore.cars.searchPh")} className={inputCls} /></Field>
      </FilterBar>

      <div className="flex items-center justify-between">
        <Segmented
          active={view}
          items={[
            { key: "models", label: t("explore.archive.tabModels", { n: models.length }), href: hrefWith("/archive", sp, { view: "models" }) },
            { key: "cars", label: t("explore.archive.tabCars", { n: cars.length }), href: hrefWith("/archive", sp, { view: "cars" }) },
          ]}
        />
        <span className="text-xs text-muted">{t("explore.archive.exitHint")}</span>
      </div>

      {view === "models" ? (
        <Card title={t("explore.archive.modelsTitle")} subtitle={t("explore.archive.modelsSub")}>
          <Table rows={models} columns={modelCols} empty={t("explore.archive.none")} />
        </Card>
      ) : (
        <Card title={t("explore.archive.carsTitle")} subtitle={t("explore.archive.carsSub")}>
          <Table rows={cars.slice(0, LIMIT)} sortable={false} columns={carCols} empty={t("explore.archive.none")} />
          {cars.length > LIMIT && <div className="mt-2 text-xs text-muted">{t("explore.cars.limited", { limit: LIMIT, n: fmt.num(cars.length) })}</div>}
        </Card>
      )}
    </div>
  );
}
