import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, Grid, PageHeader, Pill, Stat, Table, Thumb, carHref, modelHref } from "@/components/ui";
import HeroChart from "@/components/HeroChart";
import { ColorDot, EmptyDb, EventList } from "@/components/explore/bits";
import { events, hasData, insertGaps, shiftDay } from "@/lib/queries/explore";
import { configCars, configDaily, type ConfigCar } from "@/lib/queries/config";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const MAX_SERIES = 8;

function packagesOf(attrs: string | null): string[] {
  if (!attrs) return [];
  try {
    const a = JSON.parse(attrs) as { packages?: unknown; equipment_packages?: unknown };
    if (Array.isArray(a.packages)) return a.packages.map(String);
    if (a.equipment_packages && typeof a.equipment_packages === "object") return Object.keys(a.equipment_packages);
  } catch {
    /* ignore */
  }
  return [];
}

// One FINN configuration (card) with all its colours: combined stats and per-colour comparison.
export default async function ConfigPage({ params }: { params: Promise<{ brand: string; model: string; cid: string }> }) {
  const p = await params;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.cfg.title")} /><EmptyDb /></div>;
  const brand = decodeURIComponent(p.brand);
  const model = decodeURIComponent(p.model);
  const cid = decodeURIComponent(p.cid);
  const cars = configCars(brand, model, cid);
  if (!cars.length) notFound();

  const head = cars[0];
  const live = cars.filter((c) => c.live);
  const src = live.length ? live : cars;
  const prices = src.map((c) => c.price).filter((x): x is number => x != null);
  const units = live.reduce((a, c) => a + (c.availability ?? 0), 0);
  const out30 = cars.reduce((a, c) => a + (c.out30 ?? 0), 0);
  const earliest = live.map((c) => c.available_from).filter(Boolean).sort()[0] ?? null;
  const since = cars.map((c) => c.first_seen).sort()[0];
  const pkgs = packagesOf(head.attrs_json);
  const title = [head.trim_name, head.equipment_line].filter(Boolean).join(" · ");

  // charts: price per colour (stepped), stock per colour (stacked), units out (sum)
  const shown = [...live, ...cars.filter((c) => !c.live)].slice(0, MAX_SERIES);
  const key = (c: ConfigCar) => `c${c.car_id}`;
  const label = (c: ConfigCar) => `${c.color ?? c.car_id}${c.live ? "" : ` (${t("explore.cfg.gone")})`}`;
  const daily = configDaily(cars.map((c) => c.car_id));
  const byDay = new Map<string, Record<string, number | string | null>>();
  for (const d of daily) {
    const r = byDay.get(d.day) ?? { day: d.day, out: 0, stock: 0 };
    r[`p${d.car_id}`] = d.min_b2c;
    r[`a${d.car_id}`] = d.availability;
    r.out = (r.out as number) + (d.units_out ?? 0);
    r.stock = (r.stock as number) + (d.availability ?? 0);
    byDay.set(d.day, r);
  }
  const rows = [...byDay.values()];
  const priceData = insertGaps(rows.map((r) => ({ day: r.day, ...Object.fromEntries(shown.map((c) => [key(c), r[`p${c.car_id}`] ?? null])) })), "day", shown.map(key));
  const stockData = insertGaps(rows.map((r) => ({ day: r.day, ...Object.fromEntries(shown.map((c) => [key(c), r[`a${c.car_id}`] ?? null])) })), "day", shown.map(key));
  const outData = insertGaps(rows.map((r) => ({ day: r.day, out: r.out as number })), "day", ["out"]);
  const d90 = shiftDay(rows.at(-1)?.day as string ?? since.slice(0, 10), -90);
  const recent = rows.filter((r) => String(r.day) > d90);
  const stockSpark = recent.map((r) => (r.stock as number) ?? null);
  const outSpark = recent.map((r) => (r.out as number) ?? null);
  const evs = events({ car_ids: cars.map((c) => c.car_id) }, 120);

  return (
    <div className="space-y-8">
      <PageHeader
        title={`${brand} ${model} · ${title || t("explore.tree.standard")}`}
        subtitle={<>
          {[head.model_year, head.gearshift, head.fuel, head.power ? t("explore.hp", { v: head.power }) : null].filter(Boolean).join(" · ")}
          {" · "}<span className="font-mono text-xs">{t("explore.tree.card", { id: cid })}</span>
          {" · "}<Link href={modelHref(brand, model)} className="text-accent hover:underline">{t("explore.cfg.allOfModel", { m: model })}</Link>
        </>}
        actions={live.length ? <Pill tone="down">{t("explore.cfg.nLive", { n: live.length })}</Pill> : <Pill tone="up">{t("explore.notOffered")}</Pill>}
      />
      {(pkgs.length > 0 || head.interior_color) && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {head.interior_color && <span className="rounded-full border border-border bg-card px-2 py-0.5">{head.interior_color}</span>}
          {pkgs.map((x) => <span key={x} className="rounded-full bg-accent/10 px-2 py-0.5 text-accent">+ {x}</span>)}
        </div>
      )}
      <Grid cols={6}>
        <Stat label={t("explore.abPrice")} info="ab_price" value={prices.length ? fmt.eur(Math.min(...prices)) : "–"} hint={prices.length > 1 ? `${t("explore.cfg.upTo")} ${fmt.eur(Math.max(...prices))}` : undefined} />
        <Stat label={t("explore.cfg.colours")} value={`${live.length} / ${cars.length}`} hint={t("explore.cfg.coloursHint")} />
        <Stat label={t("explore.available")} info="availability" value={fmt.num(units)} hint={t("explore.cfg.unitsHint")} spark={stockSpark} />
        <Stat label={t("explore.cfg.out30")} info="units_out" value={fmt.num(out30)} hint={t("explore.cfg.out30Hint")} spark={outSpark} />
        <Stat label={t("explore.tree.from")} info="lead_time" value={earliest ? fmt.date(earliest) : "–"} />
        <Stat label={t("explore.car.firstSeen")} value={fmt.date(since?.slice(0, 10))} hint={t("explore.cfg.priceChanges", { n: cars.reduce((a, c) => a + c.price_changes, 0) })} />
      </Grid>

      <HeroChart
        metrics={[
          { key: "price", label: t("explore.cfg.m.price"), value: prices.length ? fmt.eur(Math.min(...prices)) : "–", caption: t("explore.cfg.priceByColourSub"), data: priceData, format: "eur",
            series: shown.map((c, i) => ({ key: key(c), label: label(c), step: true, slot: i + 1 })) },
          { key: "stock", label: t("explore.cfg.m.stock"), value: fmt.num(units), caption: t("explore.cfg.stockByColourSub"), data: stockData,
            series: shown.map((c, i) => ({ key: key(c), label: label(c), type: "bar" as const, stack: "s", slot: i + 1 })) },
          { key: "out", label: t("explore.cfg.m.out"), value: fmt.num(out30), caption: t("explore.cfg.outPerDaySub"), data: outData,
            series: [{ key: "out", label: t("explore.cfg.out"), type: "bar" as const, slot: 2 }] },
        ]}
        aside={
          <div>
            <h2 className="text-sm font-semibold">{t("explore.cfg.colourTable")}</h2>
            <p className="mb-3 text-xs text-muted">{t("explore.cfg.colourTableSub")}</p>
            <ul className="space-y-2">
              {cars.map((c) => (
                <li key={c.car_id} className={c.live ? "" : "opacity-50"}>
                  <Link href={carHref(c.car_id, brand, model)} className="group flex items-center gap-3">
                    <Thumb src={c.picture} alt={c.color ?? ""} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm group-hover:underline"><ColorDot hex={c.color_hex} />{c.color ?? c.car_id}</span>
                      <span className="block text-xs text-muted">{c.live ? t("explore.cfg.colourLine", { n: fmt.num(c.availability ?? 0), d: fmt.date(c.available_from) }) : t("explore.removedOn", { d: fmt.date(c.last_seen.slice(0, 10)) })}</span>
                    </span>
                    <span className="text-sm font-medium tabular">{fmt.eur(c.price)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        }
      />

      <Card title={t("explore.cfg.colourTable")} subtitle={t("explore.cfg.colourTableSub")}>
        <Table
          rows={cars}
          columns={[
            { key: "color", label: t("explore.attr.color"), render: (c) => (
              <Link href={carHref(c.car_id, brand, model)} className="group flex items-center gap-2">
                <Thumb src={c.picture} alt={c.color ?? ""} />
                <span>
                  <span className="text-accent group-hover:underline"><ColorDot hex={c.color_hex} />{c.color ?? c.car_id}</span>
                  <span className="block font-mono text-[11px] text-muted">uid {c.car_id}{c.shown_as ? <span className="ml-1.5 font-sans"><Pill>{t("explore.colorOption")}</Pill></span> : null}</span>
                </span>
              </Link>
            ), sort: (c) => c.color ?? c.car_id },
            { key: "price", label: t("explore.abPrice"), align: "right", info: "ab_price", render: (c) => <span className="whitespace-nowrap">{fmt.eur(c.price)}{c.price_net != null && <div className="text-xs text-muted">{t("explore.net")} {fmt.eur(c.price_net)}</div>}</span> },
            { key: "range", label: t("explore.archive.priceRange"), align: "right", render: (c) => <span className="whitespace-nowrap text-xs">{fmt.eur(c.min_price)} – {fmt.eur(c.max_price)}</span>, sort: (c) => c.min_price },
            { key: "price_changes", label: t("explore.archive.priceChanges"), align: "right", render: (c) => fmt.num(c.price_changes) },
            { key: "availability", label: t("explore.available"), align: "right", render: (c) => fmt.num(c.availability) },
            { key: "out30", label: t("explore.cfg.out30"), align: "right", info: "units_out", render: (c) => fmt.num(c.out30 ?? 0) },
            { key: "available_from", label: t("explore.tree.from"), render: (c) => <span className="whitespace-nowrap text-xs">{fmt.date(c.available_from)}</span> },
            { key: "days", label: t("explore.cfg.daysSeen"), align: "right", render: (c) => fmt.num(c.days) },
            { key: "status", label: t("explore.status"), render: (c) => (c.live
              ? <span className="text-xs text-muted">{t("explore.since", { d: fmt.date(c.first_seen.slice(0, 10)) })}</span>
              : <Pill tone="up">{t("explore.removedOn", { d: fmt.date(c.last_seen.slice(0, 10)) })}</Pill>), sort: (c) => (c.live ? `1${c.first_seen}` : `0${c.last_seen}`) },
          ]}
        />
      </Card>

      <Card title={t("explore.events")} subtitle={t("explore.cfg.eventsSub")}>
        <div className="max-h-[480px] overflow-auto"><EventList events={evs} /></div>
      </Card>
    </div>
  );
}
