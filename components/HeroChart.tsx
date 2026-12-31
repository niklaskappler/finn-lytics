"use client";
// The page's main visual: one large chart with a headline number, switchable between a few metrics
// (one metric at a time = one y-axis, no competing charts). Choice is kept in the URL hash-free local state.
import { useState, type ReactNode } from "react";
import TimeChart, { type ChartSeries, type ValueFormat } from "./TimeChart";
import { StatDelta } from "./ui-client";

export type HeroMetric = {
  key: string;
  label: string;
  value: string;              // headline, already formatted
  delta?: number | null;      // % change shown next to the headline
  deltaGoodWhenNegative?: boolean;
  caption?: string;           // e.g. "vs. 30 days ago · card colours"
  data: Record<string, unknown>[];
  series: ChartSeries[];
  format?: ValueFormat;
  note?: string;              // small text under the chart (method / caveat)
};

export default function HeroChart({ metrics, title, aside, height = 300 }: { metrics: HeroMetric[]; title?: ReactNode; aside?: ReactNode; height?: number }) {
  const [k, setK] = useState(metrics[0]?.key);
  const m = metrics.find((x) => x.key === k) ?? metrics[0];
  if (!m) return null;
  return (
    <section className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card xl:grid-cols-3">
      <div className="min-w-0 p-4 xl:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <div className="text-xs font-medium uppercase tracking-wide text-muted">{title}</div>}
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
              <span className="text-3xl font-semibold tracking-tight tabular">{m.value}</span>
              {m.delta != null && m.delta !== 0 && <span className="text-sm"><StatDelta delta={m.delta} goodWhenNegative={m.deltaGoodWhenNegative ?? false} /></span>}
              {m.caption && <span className="text-xs text-muted">{m.caption}</span>}
            </div>
          </div>
          <div role="tablist" className="flex flex-wrap rounded-lg border border-border p-0.5 text-xs">
            {metrics.map((x) => (
              <button key={x.key} type="button" role="tab" aria-selected={x.key === m.key} onClick={() => setK(x.key)}
                className={`rounded-md px-2.5 py-1 ${x.key === m.key ? "bg-accent text-white" : "text-muted hover:text-foreground"}`}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2">
          <TimeChart key={m.key} data={m.data} series={m.series} format={m.format} height={height} connectNulls={false} defaultRange="1y" />
        </div>
        {m.note && <p className="mt-1 text-[11px] text-muted">{m.note}</p>}
      </div>
      {aside && <div className="border-t border-border p-4 xl:border-l xl:border-t-0">{aside}</div>}
    </section>
  );
}
