// Biggest price cuts / increases over a selectable period (server components).
// Same offer: price on the first day it was listed within the period vs. the last day of the period.
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, Grid, InfoTip, Stat, Table, brandHref, carHref, modelHref, type Column } from "@/components/ui";
import { Segmented } from "@/components/explore/bits";
import { ChangeTxt } from "@/components/explore/PriceHistory";
import { RANGES, TERM_KEYS, hrefWith, one, rangeOf, type SP } from "@/components/explore/params";
import { fieldLabel } from "@/lib/events";
import { getI18n } from "@/lib/i18n/server";
import {
  groupMovers, kpisForDay, latestDay, periodMovers, priceCol, shiftDay, type GroupMover, type PeriodMover,
} from "@/lib/queries/explore";

type T = Awaited<ReturnType<typeof getI18n>>["t"];
type F = Awaited<ReturnType<typeof getI18n>>["fmt"];

/** Parse period / price basis from the URL. */
export function moverParams(sp: SP, defaultRange: "7" | "30" | "90" | "365" | "all" = "30") {
  const range = rangeOf(one(sp, "range"), defaultRange);
  const term = (TERM_KEYS as readonly string[]).includes(one(sp, "term") ?? "") ? one(sp, "term")! : "min";
  const mode = one(sp, "mode") === "b2b" ? "b2b" : "b2c";
  const col = priceCol(term, mode);
  const to = latestDay() ?? "0000-00-00";
  const from = range.key === "all" ? "0000-00-00" : shiftDay(to, -range.days);
  return { range, term, mode, col, from, to };
}

function OfferCell({ r }: { r: PeriodMover }) {
  return (
    <Link className="text-accent hover:underline" href={carHref(r.car_id, r.brand, r.model)}>
      {r.brand} {r.model}<span className="text-muted"> {r.trim_name ?? ""}{r.color ? ` · ${r.color}` : ""}</span>
    </Link>
  );
}

function RangeSelector({ sp, path, active, t }: { sp: SP; path: string; active: string; t: T }) {
  return <Segmented active={active} items={RANGES.map((r) => ({ key: r.key, label: t(`explore.range.${r.key}`), href: hrefWith(path, sp, { range: r.key }) }))} />;
}

// ---------------------------------------------------------------- compact (overview)
export async function MoversCompact({ sp, path = "/" }: { sp: SP; path?: string }) {
  const { t, fmt } = await getI18n();
  const p = moverParams(sp, "30");
  const rows = periodMovers(p.from, p.to, p.col);
  const cuts = rows.filter((r) => r.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 10);
  const ups = rows.filter((r) => r.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 10);
  const cols: Column<PeriodMover>[] = [
    { key: "car", label: t("explore.offer"), render: (r) => <OfferCell r={r} /> },
    { key: "before", label: t("explore.mv.start"), align: "right", render: (r) => fmt.eur(r.before) },
    { key: "now", label: t("explore.mv.now"), align: "right", render: (r) => fmt.eur(r.now) },
    { key: "pct", label: "Δ", align: "right", render: (r) => <ChangeTxt v={r.pct} /> },
  ];
  return (
    <Card
      title={t("explore.mv.title")}
      info="price_movers"
      subtitle={t("explore.mv.compactSub", { basis: fieldLabel(p.col, t), n: rows.length, nf: fmt.num(rows.length) })}
      actions={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <RangeSelector sp={sp} path={path} active={p.range.key} t={t} />
          <Link className="text-xs text-accent hover:underline" href={`/changes?view=movers&range=${p.range.key}`}>{t("explore.all")}</Link>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <div className="mb-1 text-xs font-medium text-muted">{t("explore.mv.cuts", { n: cuts.length })}</div>
          <Table rows={cuts} columns={cols} empty={t("explore.mv.noCuts")} />
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">{t("explore.mv.ups", { n: ups.length })}</div>
          <Table rows={ups} columns={cols} empty={t("explore.mv.noUps")} />
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- full view (/changes?view=movers)
const OFFER_SORTS: Record<string, (r: PeriodMover) => number | string> = {
  name: (r) => `${r.brand} ${r.model} ${r.trim_name ?? ""}`.toLowerCase(),
  first: (r) => r.first_day, before: (r) => r.before, now: (r) => r.now, diff: (r) => r.diff, pct: (r) => r.pct,
};
const GROUP_SORTS: Record<string, (r: GroupMover) => number | string> = {
  name: (r) => r.key.toLowerCase(), n: (r) => r.n, down: (r) => r.down, up: (r) => r.up, l4l: (r) => r.l4l,
  avg_diff: (r) => r.avg_diff, max_cut: (r) => r.max_cut ?? 0, max_rise: (r) => r.max_rise ?? 0,
};
function sortRows<R>(rows: R[], by: (r: R) => number | string, dir: "asc" | "desc") {
  const m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = by(a), y = by(b);
    return (x < y ? -1 : x > y ? 1 : 0) * m;
  });
}

const LIMIT = 200;

export async function MoversFull({ sp, path = "/changes" }: { sp: SP; path?: string }) {
  const { t, fmt } = await getI18n();
  const p = moverParams(sp, "30");
  const level = one(sp, "level") === "models" ? "models" : one(sp, "level") === "brands" ? "brands" : "offers";
  const show = one(sp, "show") === "up" ? "up" : one(sp, "show") === "all" ? "all" : "down";
  const rows = periodMovers(p.from, p.to, p.col);
  const live = kpisForDay(p.to)?.offers ?? 0;
  const down = rows.filter((r) => r.pct < 0).length;
  const up = rows.filter((r) => r.pct > 0).length;
  const market = groupMovers(rows.map((r) => ({ ...r, brand: "*" })), "brand", 1)[0];
  const sorted = [...rows].map((r) => r.pct).sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null;

  const defSort = level === "offers" ? "pct" : "l4l";
  const sort = one(sp, "sort") ?? defSort;
  const dir: "asc" | "desc" = one(sp, "dir") === "desc" || one(sp, "dir") === "asc" ? (one(sp, "dir") as "asc" | "desc") : show === "up" && level === "offers" ? "desc" : "asc";
  const head = (key: string, label: string): ReactNode => {
    const active = sort === key;
    const next = active && dir === "asc" ? "desc" : "asc";
    return (
      <Link scroll={false} href={hrefWith(path, sp, { sort: key, dir: active ? next : key === "name" ? "asc" : "desc" })} className={active ? "text-foreground" : "hover:text-foreground"}>
        {label}{active ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    );
  };

  let table: ReactNode;
  let count = 0;
  if (level === "offers") {
    const filtered = rows.filter((r) => (show === "down" ? r.pct < 0 : show === "up" ? r.pct > 0 : r.pct !== 0));
    count = filtered.length;
    const list = sortRows(filtered, OFFER_SORTS[sort] ?? OFFER_SORTS.pct, dir).slice(0, LIMIT);
    table = (
      <Table rows={list} maxHeight={640} empty={t("explore.mv.noMoves")} columns={offerColumns(t, fmt, head)} />
    );
  } else {
    const groups = groupMovers(rows, level === "brands" ? "brand" : "model", 3);
    count = groups.length;
    const list = sortRows(groups, GROUP_SORTS[sort] ?? GROUP_SORTS.l4l, dir);
    table = <Table rows={list} maxHeight={640} empty={t("explore.mv.noGroups")} columns={groupColumns(t, fmt, head, level)} />;
  }

  return (
    <div className="space-y-4">
      <Card
        title={t("explore.mv.title")}
        info="price_movers"
        subtitle={t("explore.mv.fullSub", { from: fmt.date(rows.length ? rows.reduce((a, r) => (r.first_day < a ? r.first_day : a), p.to) : p.from), to: fmt.date(p.to) })}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <RangeSelector sp={sp} path={path} active={p.range.key} t={t} />
            <span className="inline-flex items-center">
              <Segmented active={p.term} items={TERM_KEYS.map((k) => ({ key: k, label: t(`explore.term.${k}`), href: hrefWith(path, sp, { term: k }) }))} />
              <InfoTip id={p.term === "min" ? "ab_price" : "term_price"} align="right" />
            </span>
            <span className="inline-flex items-center">
              <Segmented active={p.mode} items={[
                { key: "b2c", label: t("explore.mode.b2c"), href: hrefWith(path, sp, { mode: "b2c" }) },
                { key: "b2b", label: t("explore.mode.b2b"), href: hrefWith(path, sp, { mode: "b2b" }) },
              ]} />
              <InfoTip id="gross_net" align="right" />
            </span>
          </div>
        }
      >
        <Grid cols={5}>
          <Stat label={t("explore.mv.compared")} value={fmt.num(rows.length)} hint={t("explore.mv.coverage", { live: fmt.num(live), pct: fmt.pct(live ? (rows.length / live) * 100 : null, false) })} />
          <Stat label={t("explore.mv.nCuts")} value={fmt.num(down)} />
          <Stat label={t("explore.mv.nUps")} value={fmt.num(up)} />
          <Stat label={t("explore.mv.median")} value={<ChangeTxt v={median} />} />
          <Stat label={t("explore.mv.l4l")} value={<ChangeTxt v={market?.l4l ?? null} />} info="like_for_like_index" />
        </Grid>
        {p.term === "min" && <p className="mt-2 text-xs text-muted">{t("explore.mv.minCaveat")}</p>}
      </Card>

      <Card
        title={t(`explore.mv.level.${level}`)}
        subtitle={level === "offers" ? t("explore.mv.offersSub", { n: count, nf: fmt.num(count), limit: LIMIT }) : t("explore.mv.groupsSub", { n: count, nf: fmt.num(count) })}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Segmented active={level} items={(["offers", "models", "brands"] as const).map((k) => ({ key: k, label: t(`explore.mv.level.${k}`), href: hrefWith(path, sp, { level: k, sort: null, dir: null }) }))} />
            {level === "offers" && (
              <Segmented active={show} items={(["down", "up", "all"] as const).map((k) => ({ key: k, label: t(`explore.mv.show.${k}`), href: hrefWith(path, sp, { show: k, sort: null, dir: null }) }))} />
            )}
          </div>
        }
      >
        {table}
      </Card>
    </div>
  );
}

function offerColumns(t: T, fmt: F, head: (k: string, l: string) => ReactNode): Column<PeriodMover>[] {
  return [
    { key: "car", label: head("name", t("explore.offer")), render: (r) => <OfferCell r={r} /> },
    { key: "first", label: head("first", t("explore.mv.since")), align: "right", render: (r) => <span className="text-xs">{fmt.date(r.first_day)}</span> },
    { key: "before", label: head("before", t("explore.mv.start")), align: "right", render: (r) => fmt.eur(r.before, 2) },
    { key: "now", label: head("now", t("explore.mv.now")), align: "right", render: (r) => fmt.eur(r.now, 2) },
    { key: "diff", label: head("diff", t("explore.mv.diffEur")), align: "right", render: (r) => <span className={r.diff < 0 ? "text-down" : r.diff > 0 ? "text-up" : "text-muted"}>{r.diff > 0 ? "+" : ""}{fmt.eur(r.diff, 2)}</span> },
    { key: "pct", label: head("pct", t("explore.mv.diffPct")), align: "right", render: (r) => <ChangeTxt v={r.pct} /> },
  ];
}

function groupColumns(t: T, fmt: F, head: (k: string, l: string) => ReactNode, level: "models" | "brands"): Column<GroupMover>[] {
  return [
    {
      key: "name", label: head("name", level === "brands" ? t("explore.brand") : t("explore.model")),
      render: (r) => level === "brands"
        ? <Link className="font-medium text-accent hover:underline" href={brandHref(r.brand)}>{r.brand}</Link>
        : <Link className="text-accent hover:underline" href={modelHref(r.brand, r.model!)}>{r.brand} {r.model}</Link>,
    },
    { key: "n", label: head("n", t("explore.mv.nCompared")), align: "right", render: (r) => fmt.num(r.n) },
    { key: "down", label: head("down", t("explore.mv.nCuts")), align: "right", render: (r) => fmt.num(r.down) },
    { key: "up", label: head("up", t("explore.mv.nUps")), align: "right", render: (r) => fmt.num(r.up) },
    { key: "l4l", label: head("l4l", t("explore.mv.l4lShort")), align: "right", info: "like_for_like_index", render: (r) => <ChangeTxt v={r.l4l} /> },
    { key: "avg_diff", label: head("avg_diff", t("explore.mv.avgDiff")), align: "right", render: (r) => <span className={r.avg_diff < 0 ? "text-down" : r.avg_diff > 0 ? "text-up" : "text-muted"}>{r.avg_diff > 0 ? "+" : ""}{fmt.eur(r.avg_diff, 2)}</span> },
    { key: "max_cut", label: head("max_cut", t("explore.mv.maxCut")), align: "right", render: (r) => <ChangeTxt v={r.max_cut} /> },
    { key: "max_rise", label: head("max_rise", t("explore.mv.maxRise")), align: "right", render: (r) => <ChangeTxt v={r.max_rise} /> },
  ];
}
