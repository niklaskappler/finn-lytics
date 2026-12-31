import Link from "next/link";
import { Suspense } from "react";
import TimeChart from "@/components/TimeChart";
import { Card, Grid, PageHeader, Stat, Table, CarLink, Pill, brandHref } from "@/components/ui";
import ScopeSelect from "@/components/analytics/ScopeSelect";
import { hasData, dataSegments } from "@/lib/analytics/common";
import { brandTrends, dropCandidates, forecastCharts, scopeOptions, sellOutSoon, type FcChart } from "@/lib/analytics/forecasts";
import { getI18n } from "@/lib/i18n/server";
import { glossaryText } from "@/lib/i18n/glossary";
import type { TFunction } from "@/lib/i18n/config";
import type { Formatters } from "@/lib/i18n/format";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
const HORIZONS = [30, 60, 90];
const GLOSSARY = ["holt_forecast", "rmse", "like_for_like_index", "units_out", "sellout_days", "drop_score", "brand_trend", "data_gaps"];
const INFO: Record<string, string> = { price: "holt_forecast", index: "like_for_like_index", offers: "holt_forecast", units: "holt_forecast", units_out: "units_out" };

function FcCard({ c, t, fmt }: { c: FcChart; t: TFunction; fmt: Formatters }) {
  const v = (x: number | null) => (x == null ? "–" : c.format === "eur" ? fmt.eur(x) : fmt.num(x, c.key === "index" ? 1 : 0));
  const chg = c.last && c.end != null ? ((c.end - c.last) / c.last) * 100 : null;
  return (
    <Card title={c.title} info={INFO[c.key]} subtitle={t("analytics.fc.cardSub", { now: v(c.last), end: v(c.end), chg: fmt.pct(chg), lo: v(c.lo), hi: v(c.hi) })}>
      <TimeChart
        data={c.data}
        x={c.x}
        format={c.format === "eur" ? "eur" : "num"}
        connectNulls={false}
        series={[
          { key: "actual", label: t("analytics.fc.s.actual"), slot: 1 },
          { key: "fitted", label: t("analytics.fc.s.fitted"), slot: 3, dashed: true },
          { key: "forecast", label: t("analytics.fc.s.forecast"), slot: 2, dashed: true },
        ]}
        bands={[{ low: "lo", high: "hi", label: t("analytics.fc.s.band"), slot: 2 }]}
        referenceX={c.start}
        referenceLabel={t("analytics.fc.s.ref")}
      />
      <div className="mt-2 text-xs text-muted">
        {t("analytics.fc.model", { n: c.model.n, rmse: fmt.num(c.model.rmse), unit: c.unit, a: fmt.num(c.model.alpha, 2), b: fmt.num(c.model.beta, 2), p: fmt.num(c.model.phi, 2) })}
        {c.model.n < 5 && ` · ${t("analytics.fc.tooFew")}`}
      </div>
    </Card>
  );
}

export default async function ForecastsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { t, fmt, locale } = await getI18n();
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined)) || undefined;
  const brand = one("brand");
  const model = brand ? one("model") : undefined;
  const h = HORIZONS.includes(Number(one("h"))) ? Number(one("h")) : 30;
  if (!hasData()) {
    return (
      <div>
        <PageHeader title={t("analytics.fc.title")} info="holt_forecast" />
        <Card><p className="text-sm text-muted">{t("analytics.common.noData")}</p></Card>
      </div>
    );
  }
  const scope = { brand, model };
  const opts = scopeOptions(brand);
  const t0 = performance.now();
  const { seg, charts } = forecastCharts(scope, h, t);
  const sell = seg ? sellOutSoon(scope, h, seg) : [];
  const drops = seg ? dropCandidates(scope, seg).slice(0, 25) : [];
  const trends = seg && !brand ? brandTrends(seg) : [];
  const ms = Math.round(performance.now() - t0);
  const segs = dataSegments();
  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ brand, model, h: String(h), ...extra })) if (v) p.set(k, v);
    return `/forecasts?${p}`;
  };
  const scopeLabel = model ? `${brand} ${model}` : brand ?? t("analytics.fc.market");
  const fitted = seg ? t("analytics.fc.fitted", { d0: fmt.date(seg.start), d1: fmt.date(seg.end), n: seg.days }) : "–";
  const conf = (c: string) => t(`analytics.fc.conf.${c}`);
  const gloss = GLOSSARY.map((id) => ({ id, g: glossaryText(id, locale) })).filter((x) => x.g);
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("analytics.fc.title")}
        info="holt_forecast"
        subtitle={t("analytics.fc.subtitle", { scope: scopeLabel, h, fitted })}
        actions={<span className="text-xs text-muted">{t("analytics.common.computedIn", { ms: fmt.num(ms, 0) })}</span>}
      />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Suspense>
          <ScopeSelect name="brand" value={brand ?? ""} placeholder={t("analytics.fc.market")} reset={["model"]} options={opts.brands.map((b) => ({ value: b.brand, label: `${b.brand} (${b.n})` }))} />
          {brand && <ScopeSelect name="model" value={model ?? ""} placeholder={t("analytics.fc.allModels")} options={opts.models.map((m) => ({ value: m.model, label: `${m.model} (${m.n})` }))} />}
        </Suspense>
        <span className="ml-2 text-muted">{t("analytics.fc.horizon")}:</span>
        {HORIZONS.map((x) => (
          <Link key={x} href={qs({ h: String(x) })} className={`rounded-full px-3 py-1 text-xs ${x === h ? "bg-accent/15 text-accent" : "bg-card text-muted ring-1 ring-border hover:text-foreground"}`}>
            {t("analytics.common.days", { n: x })}
          </Link>
        ))}
      </div>
      {charts.length > 0 && (
        <Grid cols={5}>
          {charts.map((c) => {
            const v = (x: number | null) => (x == null ? "–" : c.format === "eur" ? fmt.eur(x) : fmt.num(x, c.key === "index" ? 1 : 0));
            const chg = c.last && c.end != null ? ((c.end - c.last) / c.last) * 100 : null;
            const priceLike = c.format === "eur" || c.key === "index";
            return (
              <Stat key={c.key} label={c.title} info={INFO[c.key]} value={v(c.end)} delta={chg != null && Math.abs(chg) >= 0.05 ? chg : null}
                deltaGoodWhenNegative={priceLike} hint={t("analytics.fc.stripHint", { now: v(c.last), h })}
                spark={c.data.map((r) => (r.actual as number | null) ?? (r.forecast as number | null) ?? null)} />
            );
          })}
        </Grid>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {charts.map((c) => <FcCard key={c.key} c={c} t={t} fmt={fmt} />)}
      </div>
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
      <Card title={t("analytics.fc.sell.title", { h })} info="sellout_days" subtitle={t("analytics.fc.sell.sub")}>
        <Table
          rows={sell.slice(0, 30)}
          maxHeight={480}
          empty={t("analytics.fc.sell.empty")}
          columns={[
            { key: "car_id", label: t("analytics.col.offer"), render: (r) => <CarLink id={r.car_id} /> },
            { key: "brand", label: t("analytics.col.brand") },
            { key: "avail", label: t("analytics.fc.sell.avail"), align: "right", render: (r) => fmt.num(r.avail, 0) },
            { key: "out14", label: t("analytics.fc.sell.out14"), align: "right", info: "units_out", render: (r) => fmt.num(r.out14, 0) },
            { key: "slope", label: t("analytics.fc.sell.slope"), align: "right", render: (r) => fmt.num(r.slope, 2) },
            { key: "days", label: t("analytics.fc.sell.days"), align: "right", info: "sellout_days", render: (r) => fmt.num(r.days) },
            { key: "confidence", label: t("analytics.fc.sell.conf"), render: (r) => <Pill tone={r.confidence === "high" ? "accent" : "neutral"}>{conf(r.confidence)} (R² {fmt.num(r.r2, 2)})</Pill> },
          ]}
        />
      </Card>
      <Card title={t("analytics.fc.drop.title")} info="drop_score" subtitle={t("analytics.fc.drop.sub")}>
        <Table
          rows={drops}
          maxHeight={480}
          columns={[
            { key: "car_id", label: t("analytics.col.offer"), render: (r) => <CarLink id={r.car_id} /> },
            { key: "price", label: t("analytics.col.abPrice"), align: "right", info: "ab_price", render: (r) => fmt.eur(r.price) },
            { key: "avail", label: t("analytics.fc.drop.avail"), align: "right", render: (r) => fmt.num(r.avail, 0) },
            { key: "age", label: t("analytics.fc.drop.age"), align: "right", render: (r) => fmt.num(r.age, 0) },
            { key: "carCuts", label: t("analytics.fc.drop.carCuts"), align: "right" },
            { key: "modelCuts", label: t("analytics.fc.drop.modelCuts"), align: "right" },
            { key: "sinceChange", label: t("analytics.fc.drop.since"), align: "right", render: (r) => fmt.num(r.sinceChange, 0) },
            { key: "score", label: t("analytics.fc.drop.score"), align: "right", info: "drop_score" },
          ]}
        />
      </Card>
      </div>
      {!brand && (
        <Card title={t("analytics.fc.trend.title")} info="brand_trend" subtitle={t("analytics.fc.trend.sub")}>
          <Table
            rows={trends}
            maxHeight={520}
            columns={[
              { key: "brand", label: t("analytics.col.brand"), render: (r) => <Link className="text-accent hover:underline" href={brandHref(r.brand)}>{r.brand}</Link> },
              { key: "offers", label: t("analytics.col.offers"), align: "right" },
              { key: "slope30", label: t("analytics.fc.trend.slope"), align: "right", info: "brand_trend", render: (r) => <span className={r.slope30 < -0.05 ? "text-down" : r.slope30 > 0.05 ? "text-up" : "text-muted"}>{fmt.pct(r.slope30)}</span> },
              { key: "change", label: t("analytics.fc.trend.change"), align: "right", info: "like_for_like_index", render: (r) => fmt.pct(r.change) },
              { key: "r2", label: "R²", align: "right", render: (r) => fmt.num(r.r2, 2) },
              { key: "days", label: t("analytics.fc.trend.days"), align: "right" },
              { key: "go", label: "", render: (r) => <Link className="text-xs text-accent hover:underline" href={qs({ brand: r.brand, model: undefined })}>{t("analytics.fc.trend.go")} →</Link> },
            ]}
          />
        </Card>
      )}
      <details className="rounded-xl border border-border bg-card p-4 text-sm text-muted">
        <summary className="cursor-pointer font-medium text-foreground">{t("analytics.common.about")}</summary>
        <div className="mt-2">
        <b className="text-foreground">{t("analytics.fc.introBold")}</b> {t("analytics.fc.intro", { h })}{" "}
        {segs.length > 1 ? t("analytics.fc.introSegs", { n: segs.length }) : ""} {t("analytics.fc.introGaps")} {t("analytics.fc.introLimits")}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
          <span className="font-semibold">{t("analytics.common.glossary")}:</span>
          {gloss.map(({ id, g }) => <Link key={id} href={`/glossary#${id}`} className="text-accent hover:underline">{g!.term}</Link>)}
        </div>
      </div>
      </details>
    </div>
  );
}
