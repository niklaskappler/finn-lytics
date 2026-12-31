// Brand / model page body. Reading flow: context (KPI strip) → main insight (hero chart + "at a glance")
// → supporting details (one zone) → deep dives behind URL tabs (catalogue, prices, demand, activity).
import Link from "next/link";
import type { ReactNode } from "react";
import { Grid, PageTabs, Section, Stat, Table, carHref, modelHref } from "@/components/ui";
import HeroChart, { type HeroMetric } from "@/components/HeroChart";
import TimeChart from "@/components/TimeChart";
import Timeline from "@/components/explore/Timeline";
import PriceCompare, { type CompareEntity } from "@/components/explore/PriceCompare";
import { catalogTree } from "@/lib/queries/catalog";
import { insertGaps, latestCompleteSnapshot, latestDay, latestSnapshot } from "@/lib/queries/explore";
import { cheapest, demandBy, lifetimes, medianLead, presenceTimeline, priceByEntity, priceMoves, scopeSeries, weeklyFlows, flowsBy, DELIST_WINDOW, weeklyOut, type Scope } from "@/lib/queries/scope";
import { getI18n } from "@/lib/i18n/server";

const MOVE_DAYS = 90;
const SPARK_DAYS = 90;
const pct = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || b === 0 ? null : ((a - b) / b) * 100);
const shift = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export const SCOPE_TABS = ["overview", "catalogue", "prices", "demand", "activity"] as const;
export type ScopeTab = (typeof SCOPE_TABS)[number];
export const scopeTab = (v: string | undefined): ScopeTab => ((SCOPE_TABS as readonly string[]).includes(v ?? "") ? (v as ScopeTab) : "overview");

export default async function ScopeView({
  scope, tab, base, params, catalogue, catalogueCount, prices, activity,
}: {
  scope: Scope; tab: ScopeTab; base: string; params: Record<string, string | undefined>;
  catalogue: ReactNode; catalogueCount?: number; prices: ReactNode; activity: ReactNode;
}) {
  const { t, fmt } = await getI18n();
  const asOf = latestDay()!;
  const snap = latestCompleteSnapshot() ?? latestSnapshot()!;
  const isModel = !!scope.model;
  const entityHref = (k: string) => (isModel ? `${modelHref(scope.brand, scope.model!)}/config/${encodeURIComponent(k)}` : modelHref(scope.brand, k));
  const tabHref = (k: ScopeTab) => `${base}?tab=${k}`;

  // ---------------------------------------------------------------- data
  const series = scopeSeries(scope);
  const now = series.at(-1);
  const then = [...series].reverse().find((r) => r.day <= shift(asOf, -30)); // last data day ≤ 30 d ago, no interpolation
  const demand = demandBy(scope, isModel ? "config" : "model", asOf);
  const out30 = demand.reduce((a, r) => a + r.out, 0);
  const moves = priceMoves(scope, asOf, MOVE_DAYS);
  const lead = medianLead(scope, snap.id);
  const weekly = weeklyOut(scope);
  const gapRows = insertGaps(series.map((r) => ({ ...r, units_all: r.units_all !== r.units ? r.units_all : null })), "day", ["configs", "models", "units", "units_all", "min_price"]);
  const spark = gapRows.filter((r) => String(r.day) > shift(asOf, -SPARK_DAYS));
  const sp = (k: string) => spark.map((r) => (r[k] as number | null) ?? null);

  // ---------------------------------------------------------------- context: KPI strip
  const kpis = (
    <Grid cols={isModel ? 5 : 6}>
      {!isModel && <Stat label={t("explore.models")} value={fmt.num(now?.models ?? 0)} hint={then ? t("explore.sc.vs30", { v: fmt.num(then.models) }) : undefined} spark={sp("models")} />}
      <Stat label={t("explore.sc.configs")} info="config" value={fmt.num(now?.configs ?? 0)} hint={then ? t("explore.sc.vs30", { v: fmt.num(then.configs) }) : undefined} spark={sp("configs")} />
      <Stat label={t("explore.ov.unitsAvail")} info="availability" value={fmt.num(now?.units_all ?? 0)} delta={then ? pct(now?.units, then.units) : null} deltaGoodWhenNegative={false} hint={then ? t("explore.sc.vs30cmp") : undefined} spark={sp("units")} />
      <Stat label={t("explore.cfg.out30")} info="units_out" value={fmt.num(out30)} hint={now?.units ? t("explore.sc.turnover", { p: fmt.num(Math.round((out30 / Math.max(1, now.units)) * 100)) }) : undefined} spark={weekly.slice(-13).map((w) => w.out)} />
      <Stat label={t("explore.abPrice")} info="ab_price" value={fmt.eur(now?.min_price)} delta={then ? pct(now?.min_price, then.min_price) : null} hint={then ? t("explore.sc.vs30short") : undefined} spark={sp("min_price")} />
      <Stat label={t("explore.sc.lead")} info="lead_time" value={lead != null ? t("explore.car.days", { n: lead }) : "–"} hint={t("explore.sc.leadHint")} />
    </Grid>
  );

  const tabs = (
    <PageTabs
      base={base}
      params={params}
      active={tab}
      tabs={[
        { key: "overview", label: t("explore.sc.tab.overview") },
        { key: "catalogue", label: t(isModel ? "explore.sc.tab.configs" : "explore.sc.tab.models"), count: catalogueCount },
        { key: "prices", label: t("explore.sc.tab.prices") },
        { key: "demand", label: t("explore.sc.tab.demand") },
        { key: "activity", label: t("explore.sc.tab.activity") },
      ]}
    />
  );

  let body: ReactNode = null;
  if (tab === "overview") {
    const tl = presenceTimeline(scope);
    const life = lifetimes(tl.rows);
    const cheap = cheapest(scope, snap.id);
    const d90 = shift(asOf, -90);
    const newRows = tl.rows.filter((r) => r.live && r.first > d90 && r.first > tl.dataDays[0]);
    const goneRows = tl.rows.filter((r) => !r.live && r.last >= d90);
    const back = tl.rows.filter((r) => r.live && r.segments.length > 1 && r.segments.at(-1)!.from > d90 && !newRows.includes(r));
    const link = (k: string, label: string) => <Link key={k} href={entityHref(k)} className="text-accent hover:underline">{label}</Link>;
    const ent = (n: number) => t(isModel ? "explore.sc.nConfigs" : "explore.sc.nModels", { n });

    // takeaways, most important first
    const findings: ReactNode[] = [];
    if (demand[0]?.out) {
      const top = demand[0];
      findings.push(<>{t("explore.sc.fDemand")} {link(top.k, top.label || top.k)} {t("explore.sc.fDemandVal", { n: fmt.num(top.out), p: fmt.num(Math.round((top.out / Math.max(1, out30)) * 100)) })}</>);
    }
    if (cheap) findings.push(<>{t("explore.sc.fCheapest")} <Link href={carHref(cheap.car_id, cheap.brand, cheap.model)} className="text-accent hover:underline">{[isModel ? null : cheap.model, cheap.trim_name, cheap.equipment_line].filter(Boolean).join(" · ")}</Link> {t("explore.sc.fFor", { v: fmt.eur(cheap.price) })}</>);
    if ((moves.down ?? 0) + (moves.up ?? 0) > 0) findings.push(t("explore.sc.fMoves", { days: MOVE_DAYS, down: fmt.num(moves.down ?? 0), up: fmt.num(moves.up ?? 0), ad: moves.avg_down != null ? fmt.num(Math.round(moves.avg_down * 10) / 10) : "–" }));
    else findings.push(t("explore.sc.fNoMoves", { days: MOVE_DAYS }));
    if (newRows.length) findings.push(<>{t("explore.sc.fNew", { e: ent(newRows.length) })}: {newRows.slice(0, 3).map((r, i) => <span key={r.key}>{i ? ", " : ""}{link(r.key, r.label)}</span>)}{newRows.length > 3 ? " …" : ""}</>);
    if (goneRows.length) findings.push(<>{t("explore.sc.fGone", { e: ent(goneRows.length) })}: {goneRows.slice(0, 3).map((r, i) => <span key={r.key}>{i ? ", " : ""}{link(r.key, r.label)}</span>)}{goneRows.length > 3 ? " …" : ""}</>);
    if (back.length) findings.push(<>{t("explore.sc.fBack", { e: ent(back.length) })}: {back.slice(0, 3).map((r, i) => <span key={r.key}>{i ? ", " : ""}{link(r.key, r.label)}</span>)}</>);
    if (life.median != null && life.n >= 3) findings.push(t(isModel ? "explore.sc.fLifeC" : "explore.sc.fLifeM", { n: life.median, k: life.n }));

    const metrics: HeroMetric[] = [
      {
        key: "units", label: t("explore.sc.m.stock"), value: fmt.num(now?.units_all ?? 0), delta: then ? pct(now?.units, then.units) : null,
        caption: t("explore.sc.m.stockCap"), data: gapRows,
        series: [{ key: "units", label: t("explore.sc.unitsCmp"), type: "area", step: true, slot: 3 }, { key: "units_all", label: t("explore.sc.unitsAll"), step: true, slot: 5 }],
        note: t("explore.sc.stockSub"),
      },
      {
        key: "configs", label: t("explore.sc.m.range"), value: fmt.num(now?.configs ?? 0), delta: then ? pct(now?.configs, then.configs) : null,
        caption: t(isModel ? "explore.sc.m.rangeCapM" : "explore.sc.m.rangeCap", { m: fmt.num(now?.models ?? 0) }), data: gapRows,
        series: [{ key: "configs", label: t("explore.sc.configs"), step: true, slot: 1 }, ...(isModel ? [] : [{ key: "models", label: t("explore.models"), step: true, slot: 2 }])],
      },
      {
        key: "price", label: t("explore.sc.m.price"), value: fmt.eur(now?.min_price), delta: then ? pct(now?.min_price, then.min_price) : null, deltaGoodWhenNegative: true,
        caption: t("explore.sc.vs30short"), data: gapRows, format: "eur",
        series: [{ key: "min_price", label: t("explore.abPrice"), step: true, slot: 1 }],
        note: t("explore.sc.m.priceNote"),
      },
      {
        key: "out", label: t("explore.sc.m.out"), value: fmt.num(out30), caption: t("explore.sc.m.outCap"), data: weekly,
        series: [{ key: "out", label: t("explore.cfg.out"), type: "bar", slot: 2 }], note: t("explore.sc.weeklySub"),
      },
    ];

    const maxOut = Math.max(1, ...demand.slice(0, 6).map((r) => r.out));
    body = (
      <div className="space-y-8">
        <HeroChart
          metrics={metrics}
          aside={
            <div>
              <h2 className="text-sm font-semibold">{t("explore.sc.glance")}</h2>
              <p className="mb-3 text-xs text-muted">{t("explore.sc.glanceSub", { d: fmt.date(asOf) })}</p>
              <ul className="space-y-2.5 text-sm">
                {findings.map((f, i) => <li key={i} className="flex gap-2"><span className="mt-0.5 text-accent">•</span><span>{f}</span></li>)}
              </ul>
            </div>
          }
        />

        <Section title={t("explore.sc.details")} subtitle={t("explore.sc.detailsSub")}>
          <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-3 [&>*]:shadow-[1px_1px_0_0_var(--border)]">
            <div className="p-4">
              <MiniHead title={t(isModel ? "explore.sc.demandConfigs" : "explore.sc.demandModels")} href={tabHref("demand")} more={t("explore.all")} />
              {demand.length ? (
                <ul className="space-y-1.5 text-sm">
                  {demand.slice(0, 6).map((r) => (
                    <li key={r.k} className="grid grid-cols-[1fr_auto] items-center gap-x-3">
                      <Link href={entityHref(r.k)} className="truncate hover:underline">{r.label || r.k}</Link>
                      <span className="text-xs tabular text-muted">{fmt.num(r.out)}</span>
                      <span className="col-span-2 h-1.5 rounded-full bg-accent/15"><span className="block h-1.5 rounded-full bg-accent" style={{ width: `${(r.out / maxOut) * 100}%` }} /></span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">{t("explore.sc.noDemand")}</p>}
            </div>
            <div className="p-4">
              <MiniHead title={t("explore.sc.moves", { days: MOVE_DAYS })} href={tabHref("prices")} more={t("explore.all")} />
              <MovesList moves={moves.top.slice(0, 6)} isModel={isModel} />
            </div>
            <div className="p-4">
              <MiniHead title={t("explore.sc.rangeTitle")} href={tabHref("catalogue")} more={t("explore.all")} />
              <ul className="space-y-1.5 text-sm">
                {[...newRows.map((r) => ({ r, k: "new" as const })), ...back.map((r) => ({ r, k: "back" as const })), ...goneRows.map((r) => ({ r, k: "gone" as const }))].slice(0, 7).map(({ r, k }) => (
                  <li key={k + r.key} className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <span className={`mr-1.5 inline-block w-4 text-center ${k === "gone" ? "text-muted" : "text-accent"}`}>{k === "new" ? "★" : k === "back" ? "+" : "✕"}</span>
                      {link(r.key, r.label)}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{fmt.date(k === "gone" ? r.last : r.segments.at(-1)!.from)}</span>
                  </li>
                ))}
                {!newRows.length && !goneRows.length && !back.length && <li className="text-muted">{t("explore.sc.noRange")}</li>}
              </ul>
            </div>
          </div>
        </Section>

        <Section title={t(isModel ? "explore.sc.tlConfigs" : "explore.sc.tlModels")} subtitle={t("explore.sc.tlSub")} info="data_gaps">
          <div className="rounded-xl border border-border bg-card p-4">
            <Timeline
              rows={tl.rows.filter((r) => r.live || r.last >= shift(asOf, -365)).slice(0, 24)}
              dataDays={tl.dataDays.filter((d) => d >= shift(asOf, -365))}
              href={entityHref}
              fmtDate={(d) => fmt.date(d)}
              labels={{ noData: t("chart.gap"), listed: t("explore.sc.listed"), since: t("explore.sc.since"), until: t("explore.sc.until"), days: t("explore.sc.daysN"), empty: t("explore.tree.empty") }}
            />
            <div className="mt-2 text-right text-xs"><Link href={tabHref("catalogue")} className="text-accent hover:underline">{t("explore.sc.tlAll")}</Link></div>
          </div>
        </Section>
      </div>
    );
  } else if (tab === "catalogue") {
    const tl = presenceTimeline(scope);
    body = (
      <div className="space-y-8">
        {catalogue}
        <Section title={t(isModel ? "explore.sc.tlConfigs" : "explore.sc.tlModels")} subtitle={t("explore.sc.tlSub")} info="data_gaps">
          <div className="rounded-xl border border-border bg-card p-4">
            <Timeline rows={tl.rows} dataDays={tl.dataDays} href={entityHref} fmtDate={(d) => fmt.date(d)}
              labels={{ noData: t("chart.gap"), listed: t("explore.sc.listed"), since: t("explore.sc.since"), until: t("explore.sc.until"), days: t("explore.sc.daysN"), empty: t("explore.tree.empty") }} />
          </div>
        </Section>
      </div>
    );
  } else if (tab === "prices") {
    // ---- price history per model / configuration (selectable lines)
    const pe = priceByEntity(scope);
    const keys = pe.meta.map((m) => m.k);
    const idx = new Map(keys.map((k, i) => [k, `e${i}`]));
    const wide = new Map<string, Record<string, unknown>>();
    const lastOf = new Map<string, { day: string; v: number }>();
    const d30 = shift(asOf, -30);
    const at30 = new Map<string, number>();
    for (const r of pe.rows) {
      const row = wide.get(r.day) ?? { day: r.day };
      row[idx.get(r.k)!] = r.v;
      wide.set(r.day, row);
      lastOf.set(r.k, { day: r.day, v: r.v });
      if (r.day <= d30) at30.set(r.k, r.v);
    }
    const allKeys = [...idx.values()];
    const data = insertGaps([...wide.values()].sort((x, y) => String(x.day).localeCompare(String(y.day))), "day", allKeys);
    // configuration labels: trim · line, distinguished by what sets the card apart (interior, packages, …)
    const extra = new Map<string, string>();
    const year = new Map<string, string>();
    if (isModel) {
      for (const m of catalogTree({ brand: scope.brand, model: scope.model, removed: true, removedDays: 36500 }))
        for (const b of m.bases) {
          extra.set(String(b.config_id), [b.model_year, ...b.diffs].filter(Boolean).join(" · "));
          if (b.model_year) year.set(String(b.config_id), String(b.model_year));
        }
    }
    const lastDay = series.at(-1)?.day;
    const entities: CompareEntity[] = pe.meta.map((m) => {
      const l = lastOf.get(m.k);
      const live = !!l && l.day === lastDay;
      const p30 = at30.get(m.k);
      return {
        key: idx.get(m.k)!, label: m.label || m.k,
        short: isModel ? `${m.label || m.k}${year.get(m.k) ? ` ${year.get(m.k)}` : ""} (#${m.k})` : undefined,
        sub: isModel ? extra.get(m.k) || undefined : undefined,
        now: l?.v ?? null, chg30: live && p30 ? ((l!.v - p30) / p30) * 100 : null, live, href: entityHref(m.k), units: m.units ?? 0,
      };
    }).sort((x, y) => Number(y.live) - Number(x.live) || y.units - x.units || (x.now ?? 0) - (y.now ?? 0));
    const initial = entities.filter((e) => e.live).slice(0, 6).map((e) => e.key);
    body = (
      <div className="space-y-8">
        <Section title={t(isModel ? "explore.pc.titleC" : "explore.pc.titleM")} subtitle={t("explore.pc.sub")} info="ab_price">
          <PriceCompare entities={entities} data={data} initial={initial} />
        </Section>
        {prices}
        <Section title={t("explore.sc.moves", { days: MOVE_DAYS })} subtitle={t("explore.sc.movesSub", { down: fmt.num(moves.down ?? 0), up: fmt.num(moves.up ?? 0) })} info="ab_price">
          <div className="rounded-xl border border-border bg-card p-4"><MovesList moves={moves.top} isModel={isModel} /></div>
        </Section>
      </div>
    );
  } else if (tab === "demand") {
    const colours = isModel ? demandBy(scope, "color", asOf).slice(0, 12) : [];
    const turn = (r: { out: number; avg_stock: number | null }) => (r.avg_stock ? `${fmt.num(Math.round((r.out / r.avg_stock) * 100))} %` : "–");
    // ---- flows: inflows up, outflows down (mirrored), net as a line; nothing is netted inside a kind
    const flows = weeklyFlows(scope);
    // weekly points: no day-level gap padding (that would mark the 6 days between two weeks as gaps)
    const flowRows: Record<string, unknown>[] = [];
    for (const f of flows) {
      // empty weeks as explicit null rows so the time axis stays linear and gaps stay visible
      for (let d = flowRows.length ? shift(String(flowRows.at(-1)!.day), 7) : f.day; d < f.day; d = shift(d, 7)) flowRows.push({ day: d });
      flowRows.push({ day: f.day, in: f.in, added: f.added, out: -f.out, delist: -f.delist, net: f.in + f.added - f.out - f.delist });
    }
    const by = flowsBy(scope, asOf);
    const in30 = demand.reduce((a, r) => a + r.inn, 0);
    const added30 = [...by.values()].reduce((a, r) => a + r.added, 0);
    const delist30 = [...by.values()].reduce((a, r) => a + r.delist, 0);
    const net30 = in30 + added30 - out30 - delist30;
    const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${fmt.num(Math.abs(v))}`;
    const demandRows = demand.map((r) => ({ ...r, added: by.get(r.k)?.added ?? 0, delist: by.get(r.k)?.delist ?? 0 }));
    body = (
      <div className="space-y-8">
        <Section title={t("explore.fl.title")} subtitle={t("explore.fl.sub")} info="units_out">
          <div className="rounded-xl border border-border bg-card p-4">
            <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
              {[
                { l: t("explore.fl.out"), v: fmt.num(out30), h: t("explore.fl.outHint") },
                { l: t("explore.fl.in"), v: fmt.num(in30), h: t("explore.fl.inHint") },
                { l: t("explore.fl.delist"), v: fmt.num(delist30), h: t("explore.fl.delistHint", { n: DELIST_WINDOW }) },
                { l: t("explore.fl.added"), v: fmt.num(added30), h: t("explore.fl.addedHint") },
                { l: t("explore.fl.net"), v: signed(net30), h: t("explore.fl.netHint") },
              ].map((x) => (
                <div key={x.l}>
                  <dt className="text-xs text-muted">{x.l} <span className="text-[11px]">· 30 T</span></dt>
                  <dd className="text-lg font-semibold tabular">{x.v}</dd>
                  <dd className="text-[11px] leading-snug text-muted">{x.h}</dd>
                </div>
              ))}
            </dl>
            <TimeChart data={flowRows} height={300} connectNulls={false} defaultRange="1y" series={[
              { key: "in", label: t("explore.fl.in"), type: "bar", stack: "i", slot: 1 },
              { key: "added", label: t("explore.fl.added"), type: "bar", stack: "i", slot: 3 },
              { key: "out", label: t("explore.fl.out"), type: "bar", stack: "o", slot: 2 },
              { key: "delist", label: t("explore.fl.delist"), type: "bar", stack: "o", slot: 4 },
              { key: "net", label: t("explore.fl.net"), slot: 8, step: true },
            ]} />
            <p className="mt-2 text-[11px] leading-snug text-muted">{t("explore.fl.note", { n: DELIST_WINDOW })}</p>
          </div>
        </Section>
        <div className={`grid grid-cols-1 gap-8 ${colours.length ? "xl:grid-cols-2" : ""}`}>
          <Section title={t(isModel ? "explore.sc.demandConfigs" : "explore.sc.demandModels")} subtitle={t("explore.sc.demandSub")} info="turnover">
            <div className="rounded-xl border border-border bg-card p-4">
              {demand.length ? (
                <Table rows={demandRows} columns={[
                  { key: "label", label: t(isModel ? "explore.cfg.title" : "explore.model"), render: (r) => <Link href={entityHref(r.k)} className="hover:underline">{r.label || r.k}</Link> },
                  { key: "out", label: t("explore.fl.out"), align: "right", render: (r) => fmt.num(r.out) },
                  { key: "inn", label: t("explore.fl.in"), align: "right", render: (r) => fmt.num(r.inn) },
                  { key: "delist", label: t("explore.fl.delistShort"), align: "right", render: (r) => (r.delist ? fmt.num(r.delist) : "–") },
                  { key: "added", label: t("explore.fl.addedShort"), align: "right", render: (r) => (r.added ? fmt.num(r.added) : "–") },
                  { key: "avg_stock", label: t("explore.sc.avgStock"), align: "right", render: (r) => fmt.num(r.avg_stock) },
                  { key: "turn", label: t("explore.sc.turnoverCol"), align: "right", info: "turnover", render: turn, sort: (r) => (r.avg_stock ? r.out / r.avg_stock : -1) },
                ]} />
              ) : <p className="py-6 text-center text-sm text-muted">{t("explore.sc.noDemand")}</p>}
            </div>
          </Section>
          {colours.length > 0 && (
            <Section title={t("explore.sc.colours")} subtitle={t("explore.sc.coloursSub")} info="units_out">
              <div className="rounded-xl border border-border bg-card p-4">
                <Table rows={colours} columns={[
                  { key: "label", label: t("explore.attr.color") },
                  { key: "out", label: t("explore.fl.out"), align: "right", render: (r) => fmt.num(r.out) },
                  { key: "inn", label: t("explore.fl.in"), align: "right", render: (r) => fmt.num(r.inn) },
                  { key: "avg_stock", label: t("explore.sc.avgStock"), align: "right", render: (r) => fmt.num(r.avg_stock) },
                  { key: "turn", label: t("explore.sc.turnoverCol"), align: "right", render: turn, sort: (r) => (r.avg_stock ? r.out / r.avg_stock : -1) },
                ]} />
              </div>
            </Section>
          )}
        </div>
      </div>
    );
  } else {
    body = activity;
  }

  return (
    <div className="space-y-6">
      {kpis}
      {tabs}
      {body}
    </div>
  );
}

function MiniHead({ title, href, more }: { title: string; href: string; more: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <Link href={href} scroll={false} className="shrink-0 text-xs text-accent hover:underline">{more} →</Link>
    </div>
  );
}

async function MovesList({ moves, isModel }: { moves: ReturnType<typeof priceMoves>["top"]; isModel: boolean }) {
  const { t, fmt } = await getI18n();
  if (!moves.length) return <p className="text-sm text-muted">{t("explore.sc.fNoMoves", { days: MOVE_DAYS })}</p>;
  return (
    <ul className="divide-y divide-border/60 text-sm">
      {moves.map((m) => (
        <li key={m.ts + m.car_id} className="flex items-baseline justify-between gap-3 py-1.5">
          <Link href={carHref(m.car_id, m.brand, m.model)} className="min-w-0 truncate hover:underline">
            {[isModel ? null : m.model, m.trim_name].filter(Boolean).join(" · ")}{m.color ? <span className="text-muted"> · {m.color}</span> : null}
          </Link>
          <span className="shrink-0 whitespace-nowrap text-xs tabular">
            {fmt.eur(Number(m.new_value))} <span className={m.pct < 0 ? "text-down" : "text-up"}>{m.pct > 0 ? "+" : ""}{fmt.num(m.pct)} %</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
