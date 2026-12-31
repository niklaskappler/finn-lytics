import DpPrice from "@/components/explore/DpPrice";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Card, Grid, InfoTip, PageHeader, Pill, Stat, Table, Thumb, brandHref, carHref, modelHref } from "@/components/ui";
import TimeChart from "@/components/TimeChart";
import PriceHistory from "@/components/explore/PriceHistory";
import { ColorDot, EmptyDb, EventList } from "@/components/explore/bits";
import type { SP } from "@/components/explore/params";
import {
  carById, carIdForSlug, carDaily, daysBetween, events, hasData, insertGaps, labelHistory, latestCompleteSnapshot, latestObs, shiftDay, siblings, dpOf,
} from "@/lib/queries/explore";
import { holtForecast } from "@/lib/forecast";
import { delistedCar, exitKind } from "@/lib/queries/archive";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

// labels: t(`explore.attr.${key}`)
const ATTRS = [
  "trim_name", "equipment_line", "model_year", "cartype", "fuel", "gearshift", "power", "engine", "ev_range",
  "consumption", "co2", "seats", "doors", "drive", "color", "interior_color", "uid",
];

function parse<T>(s: unknown): T | null {
  if (typeof s !== "string" || !s) return null;
  try { return JSON.parse(s) as T; } catch { return null; }
}

export default async function CarPage({ params, searchParams }: { params: Promise<{ brand: string; model: string; id: string }>; searchParams: Promise<SP> }) {
  const { id: raw, brand: rawBrand, model: rawModel } = await params;
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.offer")} /><EmptyDb /></div>;
  const id = decodeURIComponent(raw);
  const car = carById(id);
  if (!car) {
    const to = carIdForSlug(id);
    const c2 = to ? carById(to) : null;
    if (c2) redirect(carHref(c2.car_id, c2.brand, c2.model));
    notFound();
  }
  // brand/model in the URL must match (model renamed etc.)
  if (decodeURIComponent(rawBrand) !== car.brand || decodeURIComponent(rawModel) !== car.model) redirect(carHref(car.car_id, car.brand, car.model));
  const obs = latestObs(id);
  const parent = obs?.shown_as ? carById(String(obs.shown_as)) : null;
  const snap = latestCompleteSnapshot();
  const live = !!obs && !!snap && obs.ts >= snap.ts;
  const prices = parse<Record<string, number>>(obs?.prices_json) ?? {};
  const km = parse<Record<string, number>>(obs?.km_json) ?? {};
  const daily = carDaily(id);
  const gone = live ? null : delistedCar(id);
  const labels = labelHistory(id);
  const sibs = siblings(car);
  const evs = events({ car_id: id }, 200);
  const path = carHref(id, car.brand, car.model);

  // per-term price table b2c vs b2b
  const terms = [...new Set(Object.keys(prices).map((k) => /^(?:b2c|b2b)_(\d+)$/.exec(k)?.[1]).filter(Boolean) as string[])].map(Number).sort((a, b) => a - b);
  const termRows = terms.map((tm) => {
    const b2c = prices[`b2c_${tm}`] ?? null;
    const b2b = prices[`b2b_${tm}`] ?? null;
    return { term: tm, b2c, b2b, b2c_old: prices[`b2c_${tm}_old`] ?? null, b2b_old: prices[`b2b_${tm}_old`] ?? null, ratio: b2c && b2b ? (b2b / b2c) * 100 : null };
  });
  const kmRows = Object.entries(km).filter(([k]) => /^extra_\d+$/.test(k)).map(([k, v]) => ({ km: Number(k.slice(6)), price: v })).sort((a, b) => a.km - b.km);

  // 30-day outlook (Holt, damped trend) on daily ab-Preis and availability
  const lastDay = daily[daily.length - 1]?.day;
  // only the last contiguous segment (no gap > 7 days), at most 120 days
  let segStart = 0;
  for (let i = daily.length - 1; i > 0; i--) {
    if (daysBetween(daily[i - 1].day, daily[i].day) > 7) { segStart = i; break; }
  }
  const tail = daily.slice(Math.max(segStart, daily.length - 120));
  const fp = holtForecast(tail.map((d) => d.min_b2c), 30, { min: 0 });
  const fa = holtForecast(tail.map((d) => d.availability), 30, { min: 0 });
  const outlook = live && lastDay && tail.length >= 7
    ? [
        // history part: missing days are null rows (gaps), never interpolated
        ...insertGaps(tail.slice(-60).map((d) => ({ day: d.day, price: d.min_b2c, units: d.availability })), "day", ["price", "units"]),
        ...fp.forecast.map((f, i) => ({ day: shiftDay(lastDay, i + 1), p_mean: Math.round(f.mean), p_lo: Math.round(f.lo), p_hi: Math.round(f.hi), u_mean: Math.round(fa.forecast[i]?.mean ?? 0), u_lo: Math.round(fa.forecast[i]?.lo ?? 0), u_hi: Math.round(fa.forecast[i]?.hi ?? 0) })),
      ]
    : [];
  if (outlook.length) {
    // connect history and forecast at the last observed point
    const last = outlook[outlook.findIndex((r) => "p_mean" in r) - 1] as Record<string, unknown>;
    last.p_mean = last.price; last.u_mean = last.units;
  }

  const recent = insertGaps(daily.map((d) => ({ day: d.day, p: d.min_b2c, a: d.availability })), "day", ["p", "a"]).slice(-90);
  const priceSpark = recent.map((r) => (r.p as number | null) ?? null);
  const stockSpark = recent.map((r) => (r.a as number | null) ?? null);
  const daysListed = new Set(daily.map((d) => d.day)).size;
  const leadRows = insertGaps(daily.map((d) => ({ day: d.day, lead: d.lead_days })), "day", ["lead"]);

  return (
    <div className="space-y-8">
      <PageHeader
        title={`${car.brand} ${car.model}`}
        subtitle={<>
          <Link href={brandHref(car.brand)} className="hover:underline">{car.brand}</Link> › <Link href={modelHref(car.brand, car.model)} className="hover:underline">{car.model}</Link>{car.config_id ? <> › <Link href={`${modelHref(car.brand, car.model)}/config/${encodeURIComponent(String(car.config_id))}`} className="hover:underline">{[car.trim_name, car.equipment_line].filter(Boolean).join(" · ") || t("explore.cfg.title")}</Link></> : null} · <span className="font-mono text-xs">uid {id}{car.slug ? ` · ${String(car.slug)}` : ""}</span>
        </>}
        actions={live ? <Pill tone="down">{t("explore.car.liveSince", { d: fmt.date(car.first_seen) })}</Pill> : <Pill tone="up">{t("explore.car.removedSince", { d: fmt.date(car.last_seen) })}</Pill>}
      />

      <Grid cols={6}>
        <Stat label={t("explore.field.minGross")} info="ab_price" value={fmt.eur(obs?.min_b2c as number)} hint={<>{obs?.min_b2b != null && <span>{t("explore.net")} {fmt.eur(obs.min_b2b as number)} · </span>}<DpPrice dp={obs ? dpOf(obs as unknown as Parameters<typeof dpOf>[0]) : null} /></>} spark={priceSpark} />
        <Stat label={t("explore.available")} info="availability" value={fmt.num(obs?.availability as number)} spark={stockSpark} />
        <Stat label={t("explore.car.availFrom")} info="lead_time" value={fmt.date(obs?.available_from as string)} hint={obs?.lead_days != null ? t("explore.car.days", { n: Number(obs.lead_days) }) : undefined} />
        <Stat label={t("explore.field.msrp")} value={fmt.eur(obs?.msrp as number)} />
        <Stat label={t("explore.leasingFactor")} info="leasing_factor" value={obs?.msrp ? fmt.num((Number(obs.min_b2c) / Number(obs.msrp)) * 100, 2) : "–"} />
        <Stat label={t("explore.car.listedFor")} value={t("explore.car.days", { n: daysListed })} hint={t("explore.car.firstSeenOn", { d: fmt.date(car.first_seen) })} />
      </Grid>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <PriceHistory scope={{ kind: "car", car_id: id }} sp={sp} path={path} defaultRange="all" />
        </div>
        <div className="space-y-4">
        <Card>
          {car.picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={String(car.picture)} alt={`${car.brand} ${car.model}`} className="mb-3 aspect-[16/10] w-full rounded-lg bg-background object-contain" />
          ) : <div className="mb-3 flex aspect-[16/10] items-center justify-center rounded-lg bg-background text-sm text-muted">{t("explore.car.noImage")}</div>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {ATTRS.filter((k) => car[k] != null && car[k] !== "").map((k) => (
              <div key={k} className="contents">
                <dt className="text-muted">{t(`explore.attr.${k}`)}</dt>
                <dd>{k === "color" ? <><ColorDot hex={car.color_hex as string} />{String(car[k])}</> : String(car[k])}</dd>
              </div>
            ))}
            <dt className="text-muted">{t("explore.car.firstSeen")}</dt><dd>{fmt.date(car.first_seen)}</dd>
            <dt className="text-muted">{t("explore.car.lastSeen")}</dt><dd>{fmt.date(car.last_seen)}</dd>
          </dl>
        </Card>
        {gone && (
          <Card title={t("explore.archive.cardTitle")} subtitle={t("explore.archive.cardSub", { d: fmt.date(gone.last_seen) })} info="lifetime">
            <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <KV label={t("explore.archive.listed")} value={`${t("explore.archive.daysListed", { n: gone.days_listed })}`} />
              <KV label={t("explore.archive.rotation")} info="relisting" value={`${t("explore.archive.offlineTimes", { n: Math.max(1, gone.offline_count) })} · ${t("explore.archive.daysSeen", { n: gone.days_observed })}`} />
              <KV label={t("explore.archive.exit.label")} value={`${t(`explore.archive.exit.${exitKind(gone.last_avail)}`)} (${t("explore.archive.lastAvail", { v: fmt.num(gone.last_avail) })})`} />
              <KV label={t("explore.archive.peakAvail")} info="availability" value={fmt.num(gone.peak_avail)} />
              <KV label={t("explore.archive.priceChg")} info="ab_price" value={`${fmt.eur(gone.first_price)} → ${fmt.eur(gone.last_price)} (${fmt.pct(gone.price_chg_pct)})`} />
              <KV label={t("explore.archive.priceRange")} value={`${fmt.eur(gone.min_price)} – ${fmt.eur(gone.max_price)}`} />
              <KV label={t("explore.archive.priceChanges")} value={fmt.num(gone.n_price_changes)} />
              <KV label={t("explore.archive.unitsOut")} info="units_out" value={fmt.num(gone.units_out)} />
            </div>
          </Card>
        )}
        {parent && (
          <div className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
            <span className="font-medium">{t("explore.car.variantOf")} </span>
            <Link href={carHref(parent.car_id, car.brand, car.model)} className="text-accent hover:underline"><ColorDot hex={parent.color_hex as string} />{String(parent.color ?? parent.slug)}</Link>
            <p className="mt-1 text-xs text-muted">{t("explore.car.variantHint")}</p>
          </div>
        )}
        </div>
      </div>

      <Card title={t("explore.car.conditions")} subtitle={obs ? `${t("explore.asOf", { d: fmt.date(obs.ts) })}${live ? "" : ` ${t("explore.car.lastObs")}`}` : undefined}>
        <div className="mb-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <KV label={t("explore.field.minGross")} info="ab_price" value={fmt.eur(obs?.min_b2c as number)} />
          <KV label={t("explore.field.minNet")} info="gross_net" value={fmt.eur(obs?.min_b2b as number)} />
          <KV label={t("explore.field.msrp")} value={fmt.eur(obs?.msrp as number)} />
          <KV label={t("explore.leasingFactor")} info="leasing_factor" value={obs?.msrp ? fmt.num((Number(obs.min_b2c) / Number(obs.msrp)) * 100, 2) : "–"} />
          <KV label={t("explore.available")} info="availability" value={t("explore.car.units", { v: fmt.num(obs?.availability) })} />
          <KV label={t("explore.car.availFrom")} info="lead_time" value={`${fmt.date(obs?.available_from)}${obs?.lead_days != null ? ` (${t("explore.car.days", { n: Number(obs.lead_days) })})` : ""}`} />
          <KV label={t("explore.car.downpayment")} value={obs?.dp_amount ? `${fmt.eur(obs.dp_amount)} → −${fmt.eur(obs.dp_discount)}${t("explore.car.perMonthShort")}` : "–"} />
          <KV label={t("explore.car.labelPromo")} info="promo_group" value={[obs?.label, obs?.groups].filter(Boolean).join(" · ") || "–"} />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Table
            rows={termRows}
            empty={t("explore.car.noTerms")}
            columns={[
              { key: "term", label: t("explore.car.term"), info: "term_price", render: (r) => `${t("explore.car.months", { n: r.term })}${obs?.default_term === r.term ? " ★" : ""}` },
              { key: "b2c", label: t("explore.gross"), align: "right", info: "strike_discount", render: (r) => <>{r.b2c_old && <s className="mr-1 text-xs text-muted">{fmt.eur(r.b2c_old)}</s>}{fmt.eur(r.b2c, 2)}</> },
              { key: "b2b", label: t("explore.netCap"), align: "right", render: (r) => <>{r.b2b_old && <s className="mr-1 text-xs text-muted">{fmt.eur(r.b2b_old)}</s>}{fmt.eur(r.b2b, 2)}</> },
              { key: "ratio", label: t("explore.car.netGross"), align: "right", info: "gross_net", render: (r) => fmt.pct(r.ratio, false) },
            ]}
          />
          <Table
            rows={kmRows}
            empty={t("explore.car.noKm")}
            columns={[
              { key: "km", label: t("explore.car.extraKm"), info: "km_package", render: (r) => `+${fmt.num(r.km)} km` },
              { key: "price", label: t("explore.car.surcharge"), align: "right", render: (r) => (r.price ? `+${fmt.eur(r.price)}` : t("explore.car.included")) },
            ]}
          />
        </div>
        {obs?.extra_km_price != null && <div className="mt-2 text-xs text-muted">{t("explore.car.extraKmPrice", { v: fmt.eur(obs.extra_km_price, 2), terms: obs.terms ?? "–" })}</div>}
      </Card>


      {outlook.length > 0 ? (
        <Card title={t("explore.car.outlook")} subtitle={t("explore.car.outlookSub")} info="holt_forecast">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-1 text-xs font-medium text-muted">{t("explore.field.minGross")}</div>
              <TimeChart data={outlook} format="eur" height={200} connectNulls={false}
                series={[{ key: "price", label: t("explore.car.actual"), step: true, slot: 1 }, { key: "p_mean", label: t("explore.car.forecast"), dashed: true, slot: 1 }]}
                bands={[{ low: "p_lo", high: "p_hi", label: t("explore.car.band95"), slot: 1 }]} />
            </div>
            <div>
              <div className="mb-1 text-xs font-medium text-muted">{t("explore.ph.availUnits")}</div>
              <TimeChart data={outlook} height={200} connectNulls={false}
                series={[{ key: "units", label: t("explore.car.actual"), step: true, slot: 3 }, { key: "u_mean", label: t("explore.car.forecast"), dashed: true, slot: 3 }]}
                bands={[{ low: "u_lo", high: "u_hi", label: t("explore.car.band95"), slot: 3 }]} />
            </div>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("explore.car.leadHistory")} subtitle={t("explore.car.leadSub")} info="lead_time">
          <TimeChart data={leadRows} height={180} connectNulls={false} series={[{ key: "lead", label: t("explore.car.daysLabel"), step: true, slot: 5 }]} />
        </Card>
        <Card title={t("explore.car.labels")} subtitle={t("explore.car.labelsSub")} info="promo_group">
          <Table
            rows={labels}
            maxHeight={220}
            empty={t("explore.car.noObs")}
            columns={[
              { key: "from", label: t("explore.ch.from"), render: (r) => fmt.date(r.from) },
              { key: "to", label: t("explore.ch.to"), render: (r) => fmt.date(r.to) },
              { key: "label", label: t("explore.label"), render: (r) => (r.label ? <Pill tone="accent">{r.label}</Pill> : <span className="text-muted">–</span>) },
              { key: "groups", label: t("explore.car.promos"), render: (r) => <span className="text-xs">{r.groups || "–"}</span> },
            ]}
          />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={t("explore.car.variants")} subtitle={t("explore.car.variantsSub")}>
          <Table
            rows={sibs}
            maxHeight={360}
            empty={t("explore.car.noVariants")}
            columns={[
              { key: "car_id", label: t("explore.offer"), render: (r) => <Link href={carHref(r.car_id, car.brand, car.model)} className="group flex items-center gap-2"><Thumb src={r.picture} alt={r.color ?? ""} className="h-7 w-12" /><span className="text-accent group-hover:underline"><ColorDot hex={r.color_hex} />{r.color ?? r.car_id}</span></Link>, sort: (r) => r.color ?? r.car_id },
              { key: "uid", label: "uid", render: (r) => <span className="font-mono text-xs">{r.car_id}{r.shown_as ? <span className="ml-1.5 font-sans"><Pill>{t("explore.colorOption")}</Pill></span> : null}</span>, sort: (r) => Number(r.car_id) },
              { key: "trim", label: t("explore.attr.trim_name"), render: (r) => <span className="text-xs">{[r.trim_name, r.equipment_line].filter(Boolean).join(" · ")}{r.same_uid ? ` · ${t("explore.car.sameUid")}` : ""}</span> },
              { key: "min_b2c", label: t("explore.abPrice"), align: "right", render: (r) => (r.live ? fmt.eur(r.min_b2c) : <span className="text-xs text-muted">{t("explore.removed")}</span>) },
              { key: "availability", label: t("explore.available"), align: "right", render: (r) => (r.live ? fmt.num(r.availability) : "–") },
            ]}
          />
        </Card>
        <Card title={t("explore.car.events")} subtitle={t("explore.ch.nEvents", { n: evs.length, nf: fmt.num(evs.length) })}>
          <div className="max-h-[360px] overflow-auto"><EventList events={evs} /></div>
        </Card>
      </div>
    </div>
  );
}

function KV({ label, value, info }: { label: string; value: React.ReactNode; info?: string }) {
  return <div><div className="text-xs text-muted">{label}{info && <InfoTip id={info} />}</div><div className="font-medium tabular">{value}</div></div>;
}
