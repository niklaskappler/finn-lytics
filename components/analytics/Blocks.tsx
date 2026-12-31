// Server component: renders analysis result blocks (charts, tables, heatmaps, stats, notes).
import Link from "next/link";
import TimeChart from "@/components/TimeChart";
import { Card, Table, CarLink, InfoTip, brandHref, modelHref, type Column } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { INTL, type Locale } from "@/lib/i18n/config";
import type { Formatters } from "@/lib/i18n/format";
import type { Block, Col, HeatmapBlock } from "@/lib/analytics/types";

type Row = Record<string, unknown>;

/** Cell formatter bound to a locale (number formats created once per render). */
export function cellRenderer(fmt: Formatters, locale: Locale) {
  const int = new Intl.NumberFormat(INTL[locale], { maximumFractionDigits: 0 });
  const ratio = new Intl.NumberFormat(INTL[locale], { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const bad = (v: unknown) => v == null || v === "" || Number.isNaN(Number(v));
  return function renderCell(c: Col, r: Row) {
    const v = r[c.key];
    switch (c.fmt) {
      case "eur": return fmt.eur(v);
      case "eur2": return fmt.eur(v, 2);
      case "pct": return fmt.pct(v, false);
      case "spct": return fmt.pct(v, true);
      case "num": return fmt.num(v);
      case "int": return bad(v) ? "–" : int.format(Math.round(Number(v)));
      case "ratio": return bad(v) ? "–" : ratio.format(Number(v));
      case "date": return fmt.date(v);
      case "car": return v ? <CarLink id={String(v)} /> : "–";
      case "brand": return v ? <Link className="text-accent hover:underline" href={brandHref(String(v))}>{String(v)}</Link> : "–";
      case "model": return v && r.brand ? <Link className="text-accent hover:underline" href={modelHref(String(r.brand), String(v))}>{String(v)}</Link> : String(v ?? "–");
      default: return v == null || v === "" ? "–" : String(v);
    }
  };
}

const numeric = new Set(["eur", "eur2", "pct", "spct", "num", "int", "ratio"]);

function toColumns(cols: Col[], render: ReturnType<typeof cellRenderer>): Column<Row>[] {
  return cols.map((c) => ({ key: c.key, label: c.label, info: c.info, align: c.align ?? (c.fmt && numeric.has(c.fmt) ? "right" : "left"), render: (r: Row) => render(c, r) }));
}

/** Sequential single-hue grid (weekday × hour). Opacity of --series-1 scales with the value. */
function Heatmap({ b }: { b: HeatmapBlock }) {
  const max = Math.max(0, ...b.cells.flat().map((c) => c.v ?? 0));
  return (
    <div className="overflow-x-auto">
      <table className={`w-full border-separate tabular ${b.compact ? "text-[9px]" : "text-[10px]"}`} style={{ borderSpacing: b.compact ? 1 : 2 }}>
        <thead>
          <tr>
            <th />
            {b.colLabels.map((c, j) => <th key={j} className="px-0.5 text-center font-normal text-muted">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {b.rowLabels.map((rl, i) => (
            <tr key={rl}>
              <th className="pr-2 text-left font-medium text-muted">{rl}</th>
              {b.cells[i].map((c, j) => {
                const p = c.v == null || max <= 0 ? 0 : 6 + Math.round((c.v / max) * 88);
                return (
                  <td
                    key={j}
                    title={c.tip}
                    className={`${b.compact ? "h-3.5 min-w-2.5 rounded-sm" : "h-7 min-w-7 rounded"} text-center ${c.v == null ? "text-muted" : p > 55 ? "text-white" : "text-foreground"} ${c.weak ? "opacity-50" : ""}`}
                    style={{ background: c.v == null ? "transparent" : `color-mix(in oklab, var(--series-1) ${p}%, var(--card))`, outline: c.v == null ? "1px dashed var(--border)" : undefined }}
                  >
                    {c.label}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {b.legend && <p className="mt-2 text-xs text-muted">{b.legend}</p>}
    </div>
  );
}

export default async function Blocks({ blocks }: { blocks: Block[] }) {
  const { fmt, locale } = await getI18n();
  const render = cellRenderer(fmt, locale);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {blocks.map((b, i) => {
        if (b.kind === "note") {
          const accent = b.tone === "accent";
          return (
            <div key={i} className={`rounded-lg border px-3 py-2 text-xs lg:col-span-2 ${accent ? "border-accent/30 bg-accent/5 text-foreground" : "border-border bg-background text-muted"}`}>
              {b.title && <div className="mb-1 text-sm font-semibold text-foreground">{b.title}{b.info && <InfoTip id={b.info} />}</div>}
              <div>{b.text}</div>
              {b.links && b.links.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-3">
                  {b.links.map((l) => <Link key={l.href} href={l.href} className="text-accent hover:underline">{l.label} →</Link>)}
                </div>
              )}
            </div>
          );
        }
        if (b.kind === "stats")
          return (
            <div key={i} className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:col-span-2">
              {b.items.map((s) => (
                <div key={s.label} className="rounded-xl border border-border bg-card p-3">
                  <div className="text-xs text-muted">{s.label}{s.info && <InfoTip id={s.info} />}</div>
                  <div className="mt-1 text-xl font-semibold tabular">{s.value}</div>
                  {s.hint && <div className="text-xs text-muted">{s.hint}</div>}
                </div>
              ))}
            </div>
          );
        const span = b.span === 2 ? "lg:col-span-2" : "";
        if (b.kind === "heatmap")
          return (
            <Card key={i} title={b.title} subtitle={b.subtitle} info={b.info} className={span}>
              <Heatmap b={b} />
            </Card>
          );
        if (b.kind === "chart")
          return (
            <Card key={i} title={b.title} subtitle={b.subtitle} info={b.info} className={span}>
              <TimeChart data={b.data.map((r) => ({ ...r }))} x={b.x} series={b.series} bands={b.bands} format={b.format} height={b.height} yDomain={b.yDomain} referenceX={b.referenceX} referenceLabel={b.referenceLabel} connectNulls={b.connectNulls ?? false} />
            </Card>
          );
        return (
          <Card key={i} title={b.title} subtitle={b.subtitle} info={b.info} className={span}>
            <Table rows={b.rows} columns={toColumns(b.columns, render)} maxHeight={b.maxHeight} />
          </Card>
        );
      })}
    </div>
  );
}
