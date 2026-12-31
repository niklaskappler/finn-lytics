// Presence timeline (Gantt-like): one row per model / configuration, bars where it was listed.
// Grey bands = days without any data (never interpolated: a bar crossing a band only means the
// entity was there before and after). Server-safe, plain HTML.
import Link from "next/link";
import type { ReactNode } from "react";
import type { TimelineRow } from "@/lib/queries/scope";

const dn = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;

export default function Timeline({
  rows, dataDays, href, fmtDate, labels,
}: {
  rows: TimelineRow[]; dataDays: string[]; href?: (key: string) => string; fmtDate: (d: string) => string;
  labels: { noData: string; listed: string; since: string; until: string; days: string; empty: ReactNode };
}) {
  if (!rows.length || !dataDays.length) return <div className="py-6 text-center text-sm text-muted">{labels.empty}</div>;
  const start = dn(rows.reduce((a, r) => (r.first < a ? r.first : a), rows[0].first));
  const end = dn(dataDays[dataDays.length - 1]);
  const span = Math.max(1, end - start + 1);
  const x = (d: string) => ((dn(d) - start) / span) * 100;
  const w = (a: string, b: string) => ((dn(b) - dn(a) + 1) / span) * 100;

  // no-data bands inside the domain
  const gaps: { from: number; to: number }[] = [];
  for (let i = 1; i < dataDays.length; i++) {
    const a = dn(dataDays[i - 1]), b = dn(dataDays[i]);
    if (b - a > 1 && b > start) gaps.push({ from: Math.max(a + 1, start), to: b - 1 });
  }
  // month ticks (at most ~12)
  const ticks: { pos: number; label: string }[] = [];
  const d0 = new Date(start * 86400000);
  const months = Math.ceil(span / 30);
  const step = Math.max(1, Math.ceil(months / 12));
  for (let m = 0; ; m += step) {
    const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + m + 1, 1));
    const v = d.getTime() / 86400000;
    if (v > end) break;
    ticks.push({ pos: ((v - start) / span) * 100, label: d.toISOString().slice(2, 7).replace("-", "/") });
  }

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="flex text-[10px] text-muted">
          <div className="w-56 shrink-0" />
          <div className="relative h-4 flex-1">
            {ticks.map((t) => <span key={t.pos} className="absolute -translate-x-1/2" style={{ left: `${t.pos}%` }}>{t.label}</span>)}
          </div>
        </div>
        {rows.map((r) => {
          const total = r.segments.reduce((a, s) => a + dn(s.to) - dn(s.from) + 1, 0);
          return (
            <div key={r.key} className={`flex items-center border-t border-border/50 py-1 ${r.live ? "" : "opacity-60"}`}>
              <div className="w-56 shrink-0 truncate pr-2 text-xs" title={r.label}>
                {href ? <Link href={href(r.key)} className="hover:underline">{r.label}</Link> : r.label}
                {r.sub && <span className="text-muted"> · {r.sub}</span>}
              </div>
              <div className="relative h-4 flex-1 rounded bg-background/60">
                {gaps.map((g) => (
                  <div key={g.from} className="absolute inset-y-0 bg-[var(--muted)] opacity-15" style={{ left: `${((g.from - start) / span) * 100}%`, width: `${((g.to - g.from + 1) / span) * 100}%` }} title={labels.noData} />
                ))}
                {ticks.map((t) => <div key={t.pos} className="absolute inset-y-0 w-px bg-border/60" style={{ left: `${t.pos}%` }} />)}
                {r.segments.map((s) => (
                  <div
                    key={s.from}
                    className={`absolute inset-y-0.5 rounded-sm ${r.live ? "bg-accent" : "bg-muted"}`}
                    style={{ left: `${x(s.from)}%`, width: `max(2px, ${w(s.from, s.to)}%)` }}
                    title={`${r.label}: ${labels.listed} ${fmtDate(s.from)} – ${fmtDate(s.to)}`}
                  />
                ))}
              </div>
              <div className="w-28 shrink-0 pl-2 text-right text-[11px] text-muted tabular">
                {r.live ? `${labels.since} ${fmtDate(r.first)}` : `${labels.until} ${fmtDate(r.last)}`}
                <div>{labels.days.replace("{n}", String(total))}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
