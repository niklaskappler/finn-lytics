import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import TimeChart from "@/components/TimeChart";
import { EmptyDb, EventItem, Field, FilterBar, Segmented, Select, inputCls } from "@/components/explore/bits";
import { MoversFull } from "@/components/explore/Movers";
import { hrefWith, many, one, type SP } from "@/components/explore/params";
import { EVENT_TYPES, eventTypeLabel } from "@/lib/events";
import { brandList, eventCount, eventDayTypeCounts, events, hasData, insertGaps, modelList, type EventFilter } from "@/lib/queries/explore";
import { getI18n } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
const PAGE = 100;

export default async function ChangesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmt } = await getI18n();
  if (!hasData()) return <div><PageHeader title={t("explore.ch.title")} /><EmptyDb /></div>;
  const view = one(sp, "view") === "movers" ? "movers" : "log";
  const tabs = (
    <Segmented active={view} items={[
      { key: "log", label: t("explore.ch.tabLog"), href: "/changes" },
      { key: "movers", label: t("explore.ch.tabMovers"), href: "/changes?view=movers" },
    ]} />
  );

  if (view === "movers") {
    return (
      <div className="space-y-4">
        <PageHeader title={t("explore.ch.title")} subtitle={t("explore.ch.moversSub")} actions={tabs} />
        <MoversFull sp={sp} path="/changes" />
      </div>
    );
  }

  const types = many(sp, "type");
  const brand = one(sp, "brand");
  const f: EventFilter = {
    types,
    brand,
    model: one(sp, "model"),
    q: one(sp, "q"),
    from: one(sp, "from"),
    to: one(sp, "to"),
    minDrop: one(sp, "drop") ? Number(one(sp, "drop")) : undefined,
    newOnly: one(sp, "new") === "1",
  };
  const page = Math.max(1, Number(one(sp, "page") ?? 1) || 1);
  const total = eventCount(f);
  const rows = events(f, PAGE, (page - 1) * PAGE);
  const pages = Math.max(1, Math.ceil(total / PAGE));

  // per-day counts by type: top 7 types + Other
  const counts = eventDayTypeCounts(f);
  const byType = new Map<string, number>();
  for (const c of counts) byType.set(c.type, (byType.get(c.type) ?? 0) + c.n);
  const ranked = [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([ty]) => ty);
  const shown = ranked.length > 8 ? ranked.slice(0, 7) : ranked;
  const hasOther = ranked.length > 8;
  const dayMap = new Map<string, Record<string, unknown>>();
  for (const c of counts) {
    const r = dayMap.get(c.day) ?? { day: c.day };
    const key = shown.includes(c.type) ? c.type : "other";
    r[key] = ((r[key] as number) ?? 0) + c.n;
    dayMap.set(c.day, r);
  }
  const seriesKeys = [...shown, ...(hasOther ? ["other"] : [])];
  const chartRows = insertGaps([...dayMap.values()], "day", seriesKeys);
  const typeTotals = ranked.map((ty) => ({ ty, n: byType.get(ty)! }));

  // group page rows by day
  const groups: { day: string; items: typeof rows }[] = [];
  for (const r of rows) {
    const g = groups[groups.length - 1];
    if (g && g.day === r.day) g.items.push(r);
    else groups.push({ day: r.day, items: [r] });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("explore.ch.title")}
        info="noise_filter"
        subtitle={`${t("explore.ch.nEvents", { n: total, nf: fmt.num(total) })}${types.length ? ` · ${types.map((ty) => eventTypeLabel(ty, t)).join(", ")}` : ""}`}
        actions={tabs}
      />
      <FilterBar action="/changes">
        <Field label={t("explore.brand")}><Select name="brand" value={brand} options={brandList()} /></Field>
        <Field label={t("explore.model")}><Select name="model" value={f.model} options={modelList(brand)} /></Field>
        <Field label={t("explore.filter.search")}><input name="q" defaultValue={f.q} placeholder={t("explore.ch.searchPh")} className={inputCls} /></Field>
        <Field label={t("explore.ch.from")}><input type="date" name="from" defaultValue={f.from} className={inputCls} /></Field>
        <Field label={t("explore.ch.to")}><input type="date" name="to" defaultValue={f.to} className={inputCls} /></Field>
        <Field label={t("explore.ch.minDrop")}><input type="number" min={0} step={0.5} name="drop" defaultValue={one(sp, "drop")} className={`${inputCls} w-24`} /></Field>
        <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="new" value="1" defaultChecked={f.newOnly} /> {t("explore.ch.newOnly")}</label>
        <fieldset className="flex basis-full flex-wrap gap-x-3 gap-y-1 text-xs">
          <legend className="mb-1 text-muted">{t("explore.type")}</legend>
          {EVENT_TYPES.map((ty) => (
            <label key={ty.type} className="flex items-center gap-1">
              <input type="checkbox" name="type" value={ty.type} defaultChecked={types.includes(ty.type)} />
              {eventTypeLabel(ty.type, t)}
            </label>
          ))}
        </fieldset>
      </FilterBar>

      <Card title={t("explore.ch.perDay")} subtitle={t("explore.ch.perDaySub")} info="data_gaps">
        <TimeChart
          data={chartRows}
          height={220}
          connectNulls={false}
          series={seriesKeys.map((k, i) => ({ key: k, label: k === "other" ? t("explore.other") : eventTypeLabel(k, t), type: "bar" as const, stack: "s", slot: i + 1 }))}
        />
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {typeTotals.map(({ ty, n }) => (
            <Link key={ty} href={hrefWith("/changes", sp, { type: ty, page: null })} className="rounded-full bg-background px-2 py-0.5 text-muted hover:text-foreground">
              {eventTypeLabel(ty, t)}: <span className="tabular">{fmt.num(n)}</span>
            </Link>
          ))}
        </div>
      </Card>

      <Card title={t("explore.ch.pageOf", { page, pages })} actions={<Pager sp={sp} page={page} pages={pages} prev={t("explore.ch.prev")} next={t("explore.ch.next")} />}>
        {groups.length ? groups.map((g) => (
          <div key={g.day} className="mb-3">
            <div className="sticky top-12 z-10 bg-card py-1 text-xs font-semibold text-muted">{fmt.date(g.day)} · {g.items.length}</div>
            <ul className="divide-y divide-border/60">{g.items.map((e) => <EventItem key={e.id} e={e} />)}</ul>
          </div>
        )) : <div className="py-6 text-center text-sm text-muted">{t("explore.ch.noEvents")}</div>}
        <div className="mt-2 flex justify-end"><Pager sp={sp} page={page} pages={pages} prev={t("explore.ch.prev")} next={t("explore.ch.next")} /></div>
      </Card>
    </div>
  );
}

function Pager({ sp, page, pages, prev, next }: { sp: SP; page: number; pages: number; prev: string; next: string }) {
  if (pages <= 1) return null;
  const cls = "rounded-md border border-border px-2 py-1 text-xs";
  return (
    <div className="flex items-center gap-1">
      {page > 1 && <Link className={cls} href={hrefWith("/changes", sp, { page: 1 })}>«</Link>}
      {page > 1 && <Link className={cls} href={hrefWith("/changes", sp, { page: page - 1 })}>‹ {prev}</Link>}
      <span className="px-2 text-xs text-muted">{page}/{pages}</span>
      {page < pages && <Link className={cls} href={hrefWith("/changes", sp, { page: page + 1 })}>{next} ›</Link>}
      {page < pages && <Link className={cls} href={hrefWith("/changes", sp, { page: pages })}>»</Link>}
    </div>
  );
}
