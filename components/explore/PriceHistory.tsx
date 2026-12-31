// idealo-style price & availability history block for a car, model, brand or the market.
// No interpolation: missing days (and hourly gaps > 2 h) render as gaps.
import type { ReactNode } from "react";
import TimeChart from "@/components/TimeChart";
import { Card, Delta, InfoTip, Table } from "@/components/ui";
import { Segmented } from "@/components/explore/bits";
import { RANGES, TERM_KEYS, hrefWith, one, rangeOf, type SP } from "@/components/explore/params";
import { carHourly, dailySeries, insertGaps, priceCol, priceIndex, shiftDay, type Scope } from "@/lib/queries/explore";
import { fieldLabel } from "@/lib/events";
import { getI18n } from "@/lib/i18n/server";

type Pt = { x: string; mn: number | null; av: number | null; mx: number | null; n: number | null; units: number | null; out: number | null; der?: number };

function pctChange(a: number | null | undefined, b: number | null | undefined) {
  return a == null || b == null || b === 0 ? null : ((a - b) / b) * 100;
}
/** Value of the last point with x <= day (nearest earlier). */
function valueAt(pts: Pt[], day: string): number | null {
  let v: number | null = null;
  for (const p of pts) {
    if (p.x.slice(0, 10) > day) break;
    if (p.mn != null) v = p.mn;
  }
  return v;
}

export default async function PriceHistory({
  scope, sp, path, defaultRange = "90", title,
}: {
  scope: Scope;
  sp: SP;
  path: string;
  defaultRange?: string;
  title?: string;
}) {
  const { t, fmt } = await getI18n();
  const range = rangeOf(one(sp, "range"), defaultRange as "90");
  const term = one(sp, "term") ?? "min";
  const modeQ = one(sp, "mode");
  const mode = modeQ === "b2b" || modeQ === "dp" ? modeQ : "b2c";
  const isDp = mode === "dp";
  const col = priceCol(term, mode);
  const isCar = scope.kind === "car";
  const cardTitle = title ?? t("explore.ph.title");

  const daily = dailySeries(scope, col);
  if (!daily.length) {
    return <Card title={cardTitle}><div className="py-8 text-center text-sm text-muted">{t("explore.ph.noHistory")}</div></Card>;
  }
  const lastDay = daily[daily.length - 1].day;
  const fromDay = range.key === "all" ? "0000-00-00" : shiftDay(lastDay, -range.days);

  // full (unfiltered) series in the chosen column for the 7/30-day comparisons
  const allPts: Pt[] = daily.map((r) => ({ x: r.day, mn: r.mn, av: r.av, mx: r.mx, n: r.n, units: r.units, out: r.out, der: r.der }));
  let pts: Pt[];
  let hourly = false;
  if (isCar && range.days <= 30) {
    hourly = true;
    pts = carHourly(scope.car_id, col, `${fromDay} 00:00`).map((r) => ({ x: r.ts, mn: r.price, av: r.price, mx: r.price, n: 1, units: r.availability, out: null, der: r.der }));
    if (!pts.length) { hourly = false; pts = allPts.filter((p) => p.x >= fromDay); }
  } else {
    pts = allPts.filter((p) => p.x >= fromDay);
  }

  const priced = pts.filter((p) => p.mn != null);
  const cur = [...allPts].reverse().find((p) => p.mn != null) ?? null;
  const curVal = isCar && hourly ? ([...pts].reverse().find((p) => p.mn != null)?.mn ?? cur?.mn ?? null) : cur?.mn ?? null;
  let lo: Pt | null = null, hi: Pt | null = null;
  for (const p of priced) {
    if (!lo || (p.mn as number) < (lo.mn as number)) lo = p;
    if (!hi || (p.mx ?? -1) > (hi.mx ?? -1)) hi = p;
  }
  const avgs = priced.map((p) => p.av as number);
  const avg = avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null;
  const d7 = pctChange(cur?.mn, valueAt(allPts, shiftDay(lastDay, -7)));
  const d30 = pctChange(cur?.mn, valueAt(allPts, shiftDay(lastDay, -30)));

  let idxRows: { day: string; idx: number }[] = [];
  let idxChange: number | null = null;
  if (!isCar) {
    const full = priceIndex(scope, col);
    const inRange = full.filter((r) => r.day >= fromDay);
    const base = inRange[0]?.idx ?? 100;
    idxRows = inRange.map((r) => ({ day: r.day, idx: Math.round((r.idx / base) * 10000) / 100 }));
    idxChange = idxRows.length ? idxRows[idxRows.length - 1].idx - 100 : null;
  }

  const x = hourly ? "ts" : "day";
  const yLo = priced.length ? Math.min(...priced.map((p) => p.mn as number)) : 0;
  const yHi = priced.length ? Math.max(...priced.map((p) => (p.mx ?? p.mn) as number)) : 0;
  const pad = Math.max(10, (yHi - yLo) * 0.08);
  const yDomain: [number, number] = [Math.max(0, Math.floor((yLo - pad) / 10) * 10), Math.ceil((yHi + pad) / 10) * 10];
  // down-payment price: delivered values solid, reconstructed ones dashed ("mnd"); the point where the
  // source switches is put in both series so the line stays continuous
  const chartRows = insertGaps(
    pts.map((p, i) => {
      const r: Record<string, unknown> = { [x]: p.x, mn: p.mn, av: p.av, mx: p.mx, n: p.n, units: p.units, out: p.out };
      if (isDp) {
        const der = !!p.der, prevDer = i > 0 ? !!pts[i - 1].der : der;
        r.mn = !der || prevDer !== der ? p.mn : null;
        r.mnd = der || prevDer !== der ? p.mn : null;
      }
      return r;
    }),
    x, ["mn", "mnd", "av", "mx", "n", "units", "out"],
  );
  const anyDerived = isDp && pts.some((p) => p.der);
  const idxChart = insertGaps(idxRows, "day", ["idx"]);

  // price changes table (changes of min, and avg for aggregates)
  const changes: { x: string; from: number; to: number; pct: number; avg: number | null }[] = [];
  let prev: number | null = null;
  for (const p of pts) {
    if (p.mn == null) continue;
    if (prev != null && Math.abs(p.mn - prev) >= 0.005) changes.push({ x: p.x, from: prev, to: p.mn, pct: ((p.mn - prev) / prev) * 100, avg: p.av });
    prev = p.mn;
  }
  changes.reverse();

  const priceLabel = fieldLabel(col, t);

  return (
    <Card
      title={cardTitle}
      info="data_gaps"
      subtitle={`${priceLabel} · ${hourly ? t("explore.ph.hourly") : t("explore.ph.daily")} · ${t("explore.ph.gapsHint")}`}
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Segmented active={range.key} items={RANGES.map((r) => ({ key: r.key, label: t(`explore.range.${r.key}`), href: hrefWith(path, sp, { range: r.key }) }))} />
          {!isDp && <span className="inline-flex items-center">
            <Segmented active={term} items={TERM_KEYS.map((k) => ({ key: k, label: t(`explore.term.${k}`), href: hrefWith(path, sp, { term: k }) }))} />
            <InfoTip id={term === "min" ? "ab_price" : "term_price"} align="right" />
          </span>}
          <span className="inline-flex items-center">
            <Segmented active={mode} items={[
              { key: "b2c", label: t("explore.mode.b2c"), href: hrefWith(path, sp, { mode: "b2c" }) },
              { key: "b2b", label: t("explore.mode.b2b"), href: hrefWith(path, sp, { mode: "b2b" }) },
              { key: "dp", label: t("explore.mode.dp"), href: hrefWith(path, sp, { mode: "dp" }) },
            ]} />
            <InfoTip id="gross_net" align="right" />
          </span>
        </div>
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <div className="col-span-2 rounded-lg bg-background p-3 md:col-span-1 lg:col-span-2">
          <div className="text-xs text-muted">{isCar ? t("explore.ph.current") : t("explore.ph.currentCheapest")}</div>
          <div className="text-3xl font-semibold tabular">{fmt.eur(curVal)}<span className="text-sm font-normal text-muted"> {t("explore.perMonth")}</span></div>
          <div className="mt-1 flex gap-3 text-xs">
            <span>{t("explore.range.7")}: <ChangeTxt v={d7} /></span>
            <span>{t("explore.range.30")}: <ChangeTxt v={d30} /></span>
            {!isCar && <span className="text-muted">Ø {fmt.eur(cur?.av)} · {t("explore.nOffers", { n: cur?.n ?? 0, nf: fmt.num(cur?.n) })}</span>}
          </div>
        </div>
        <MiniStat label={isCar ? t("explore.ph.lowCar") : t("explore.ph.low")} value={fmt.eur(lo?.mn)} hint={lo ? fmt.date(lo.x) : undefined} />
        <MiniStat label={t("explore.ph.high")} value={fmt.eur(hi?.mx)} hint={hi ? fmt.date(hi.x) : undefined} />
        <MiniStat label={t("explore.ph.avg")} value={fmt.eur(avg)} hint={isCar ? undefined : t("explore.ph.avgHint")} info={isCar ? undefined : "mix_effect"} />
        {!isCar ? (
          <MiniStat label={t("explore.ph.index")} value={<ChangeTxt v={idxChange} />} hint={t("explore.ph.indexHint")} info="like_for_like_index" />
        ) : (
          <MiniStat label={t("explore.ph.changes")} value={fmt.num(changes.length)} hint={t("explore.ph.inPeriod")} />
        )}
      </div>

      {!isCar && <div className="mb-1 text-xs text-muted">{t("explore.ph.bandHint")}<InfoTip id="price_band" /></div>}
      <TimeChart
        data={chartRows}
        x={x}
        format="eur"
        height={260}
        yDomain={yDomain}
        connectNulls={false}
        series={isCar ? [
          { key: "mn", label: isDp ? t("explore.ph.dpApi") : priceLabel, step: true, slot: 1 },
          ...(anyDerived ? [{ key: "mnd", label: t("explore.ph.dpDerived"), step: true, slot: 1, dashed: true }] : []),
        ] : [
          { key: "mn", label: isDp ? `${t("explore.ph.lowest")} · ${t("explore.ph.dpApi")}` : t("explore.ph.lowest"), step: true, slot: 1 },
          ...(anyDerived ? [{ key: "mnd", label: `${t("explore.ph.lowest")} · ${t("explore.ph.dpDerived")}`, step: true, slot: 1, dashed: true }] : []),
          { key: "av", label: t("explore.ph.average"), step: true, slot: 2, dashed: true },
        ]}
        bands={isCar ? [] : [{ low: "mn", high: "mx", label: t("explore.ph.band"), slot: 1 }]}
      />
      {isDp && <p className="mt-2 text-xs leading-snug text-muted">{t("explore.ph.dpNote")}{anyDerived ? ` ${t("explore.ph.dpDerivedNote")}` : ""}</p>}

      <div className={`mt-4 grid grid-cols-1 gap-4 ${isCar ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">{t("explore.ph.availUnits")}<InfoTip id="availability" /></div>
          <TimeChart data={chartRows} x={x} height={160} connectNulls={false} series={[{ key: "units", label: t("explore.available"), type: "area", step: true, slot: 3 }]} />
        </div>
        {!isCar && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">{t("explore.ph.nOffers")}</div>
            <TimeChart data={chartRows} x={x} height={160} connectNulls={false} series={[{ key: "n", label: t("explore.offers"), step: true, slot: 4 }]} />
          </div>
        )}
        {!isCar ? (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">{t("explore.ph.indexChart")}</div>
            <TimeChart data={idxChart} height={160} connectNulls={false} series={[{ key: "idx", label: t("explore.index"), step: true, slot: 7 }]} />
          </div>
        ) : (
          <div>
            <div className="mb-1 text-xs font-medium text-muted">{t("explore.ph.outPerDay")}<InfoTip id="units_out" /></div>
            <TimeChart data={insertGaps(allPts.filter((p) => p.x >= fromDay).map((p) => ({ day: p.x, out: p.out })), "day", ["out"])}
              height={160} connectNulls={false} series={[{ key: "out", label: t("explore.unitsOut"), type: "bar", slot: 2 }]} />
          </div>
        )}
      </div>

      <details className="mt-4" open={changes.length > 0 && changes.length <= 8}>
        <summary className="cursor-pointer text-xs font-medium text-muted">{t("explore.ph.changesInPeriod", { n: changes.length })}</summary>
        <Table
          rows={changes.slice(0, 40)}
          empty={t("explore.ph.noChanges")}
          columns={[
            { key: "x", label: hourly ? t("explore.ph.time") : t("explore.day"), render: (r) => fmt.date(r.x) },
            { key: "from", label: isCar ? t("explore.ph.old") : t("explore.ph.minOld"), align: "right", render: (r) => fmt.eur(r.from, 2) },
            { key: "to", label: isCar ? t("explore.ph.new") : t("explore.ph.minNew"), align: "right", render: (r) => fmt.eur(r.to, 2) },
            { key: "pct", label: t("explore.change"), align: "right", render: (r) => <ChangeTxt v={r.pct} /> },
            ...(isCar ? [] : [{ key: "avg", label: t("explore.ph.avgThatDay"), align: "right" as const, render: (r: { avg: number | null }) => fmt.eur(r.avg) }]),
          ]}
        />
      </details>
    </Card>
  );
}

function MiniStat({ label, value, hint, info }: { label: string; value: ReactNode; hint?: ReactNode; info?: string }) {
  return (
    <div className="rounded-lg bg-background p-3">
      <div className="text-xs text-muted">{label}{info && <InfoTip id={info} />}</div>
      <div className="text-lg font-semibold tabular">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** Colored percent change (price down = green, up = red), locale-aware. */
export function ChangeTxt({ v }: { v: number | null | undefined }) {
  return <span className="whitespace-nowrap"><Delta pct={v} /></span>;
}
