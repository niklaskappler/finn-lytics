"use client";
// Price history per model / configuration: pick up to 8 entities from the list, they are drawn as
// stepped ab-price lines in one chart. An entity keeps its colour slot while selected (colour follows
// the entity, not its rank); a 9th selection is refused instead of inventing a new hue.
import Link from "next/link";
import { useMemo, useState } from "react";
import TimeChart from "@/components/TimeChart";
import { useI18n } from "@/lib/i18n/client";

export type CompareEntity = { key: string; label: string; short?: string; sub?: string; now: number | null; chg30: number | null; live: boolean; href: string; units: number };
const MAX = 8;

export default function PriceCompare({ entities, data, initial }: { entities: CompareEntity[]; data: Record<string, unknown>[]; initial: string[] }) {
  const { t, fmt } = useI18n();
  // key -> slot (1..8), stable while selected
  const [slots, setSlots] = useState<Map<string, number>>(() => new Map(initial.slice(0, MAX).map((k, i) => [k, i + 1])));
  const [q, setQ] = useState("");
  const [showGone, setShowGone] = useState(false);

  const toggle = (k: string) => {
    setSlots((prev) => {
      const next = new Map(prev);
      if (next.has(k)) next.delete(k);
      else {
        if (next.size >= MAX) return prev;
        const used = new Set(next.values());
        let s = 1;
        while (used.has(s)) s++;
        next.set(k, s);
      }
      return next;
    });
  };

  const list = useMemo(
    () => entities.filter((e) => (showGone || e.live || slots.has(e.key)) && (!q || `${e.label} ${e.sub ?? ""}`.toLowerCase().includes(q.toLowerCase()))),
    [entities, showGone, q, slots],
  );
  const series = [...slots].map(([k, slot]) => {
    const e = entities.find((x) => x.key === k)!;
    return { key: k, label: e.short ?? e.label, step: true, slot };
  });

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card xl:grid-cols-3">
      <div className="min-w-0 p-4 xl:col-span-2">
        {series.length ? (
          <TimeChart data={data} series={series} format="eur" height={340} connectNulls={false} defaultRange="1y" seriesLegend={false} />
        ) : <div className="flex h-[340px] items-center justify-center text-sm text-muted">{t("explore.pc.pick")}</div>}
        <p className="mt-1 text-[11px] text-muted">{t("explore.pc.note")}</p>
      </div>
      <div className="flex min-h-0 flex-col border-t border-border p-4 xl:border-l xl:border-t-0">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs text-muted">{t("explore.pc.selected", { n: slots.size, max: MAX })}</span>
          <span className="flex gap-2 text-xs">
            {slots.size > 0 && <button type="button" onClick={() => setSlots(new Map())} className="text-accent hover:underline">{t("explore.pc.clear")}</button>}
            <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={showGone} onChange={(e) => setShowGone(e.target.checked)} />{t("explore.pc.gone")}</label>
          </span>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("explore.pc.search")} className="mb-2 rounded-md border border-border bg-background px-2 py-1 text-sm" />
        <ul className="max-h-[300px] space-y-0.5 overflow-auto pr-1 text-sm">
          {list.map((e) => {
            const slot = slots.get(e.key);
            const full = !slot && slots.size >= MAX;
            return (
              <li key={e.key}>
                <button
                  type="button"
                  onClick={() => toggle(e.key)}
                  disabled={full}
                  aria-pressed={!!slot}
                  title={full ? t("explore.pc.full", { max: MAX }) : undefined}
                  className={`grid w-full grid-cols-[14px_1fr_auto] items-center gap-2 rounded-md px-1.5 py-1 text-left ${slot ? "bg-background" : "hover:bg-background/60"} ${full ? "opacity-40" : ""} ${e.live ? "" : "text-muted"}`}
                >
                  <span className="h-2.5 w-2.5 rounded-full border border-border" style={slot ? { background: `var(--series-${slot})`, borderColor: `var(--series-${slot})` } : undefined} />
                  <span className="min-w-0">
                    <span className="block truncate">{e.label}</span>
                    {e.sub && <span className="block truncate text-[11px] text-muted">{e.sub}</span>}
                  </span>
                  <span className="text-right text-xs tabular">
                    {fmt.eur(e.now)}
                    {e.chg30 != null && Math.abs(e.chg30) >= 0.05 && <span className={`block ${e.chg30 < 0 ? "text-down" : "text-up"}`}>{e.chg30 > 0 ? "+" : ""}{fmt.num(Math.round(e.chg30 * 10) / 10)} %</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {slots.size > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
            {[...slots.keys()].map((k) => {
              const e = entities.find((x) => x.key === k)!;
              return <Link key={k} href={e.href} className="text-accent hover:underline">{e.short ?? e.label} →</Link>;
            })}
          </div>
        )}
      </div>
    </div>
  );
}
