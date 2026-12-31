// Small server components shared by explore pages.
import Link from "next/link";
import type { ReactNode } from "react";
import { describeEvent, eventTypeLabel, type EventRow } from "@/lib/events";
import { brandHref, carHref, modelHref } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";

/** Segmented control made of links. */
export function Segmented({ items, active }: { items: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-border text-xs">
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          scroll={false}
          className={`px-2.5 py-1 ${it.key === active ? "bg-accent text-white" : "bg-card text-muted hover:bg-background hover:text-foreground"} border-r border-border last:border-r-0`}
        >
          {it.label}
        </Link>
      ))}
    </div>
  );
}

const toneCls = { up: "text-up bg-up/10", down: "text-down bg-down/10", accent: "text-accent bg-accent/10", neutral: "text-muted bg-background" };

export async function EventItem({ e, showTime = true, showLinks = true }: { e: EventRow; showTime?: boolean; showLinks?: boolean }) {
  const { t, fmt } = await getI18n();
  const d = describeEvent(e, t);
  const typeLabel = eventTypeLabel(e.type, t);
  return (
    <li className="flex items-start gap-2 py-1.5 text-sm">
      <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-semibold ${toneCls[d.tone]}`} title={typeLabel}>
        {d.icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate" title={d.title}>
          {showLinks && e.car_id && e.brand && e.model && e.type.startsWith("config_") ? <Link href={`${modelHref(e.brand, e.model)}/config/${encodeURIComponent(e.car_id)}`} className="hover:underline">{d.title}</Link>
            : showLinks && e.car_id ? <Link href={carHref(e.car_id, e.brand, e.model)} className="hover:underline">{d.title}</Link>
            : showLinks && e.brand && e.model ? <Link href={modelHref(e.brand, e.model)} className="hover:underline">{d.title}</Link>
            : showLinks && e.brand ? <Link href={brandHref(e.brand)} className="hover:underline">{d.title}</Link>
            : d.title}
        </div>
        {d.detail && <div className="truncate text-xs text-muted" title={d.detail}>{d.detail}</div>}
        {showTime && <div className="text-xs text-muted">{fmt.date(e.ts)} · {typeLabel}{e.car_id ? ` · ${e.car_id}` : ""}</div>}
      </div>
    </li>
  );
}

export async function EventList({ events, empty, showTime = true }: { events: EventRow[]; empty?: string; showTime?: boolean }) {
  const { t } = await getI18n();
  if (!events.length) return <div className="py-6 text-center text-sm text-muted">{empty ?? t("explore.noEvents")}</div>;
  return <ul className="divide-y divide-border/60">{events.map((e, i) => <EventItem key={e.id ?? i} e={e} showTime={showTime} />)}</ul>;
}

/** Horizontal share bars (no chart lib needed). */
export async function ShareBars({ rows, max = 12 }: { rows: { label: string; value: number; href?: string }[]; max?: number }) {
  const { t, fmt } = await getI18n();
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  const top = [...rows].sort((a, b) => b.value - a.value);
  const shown = top.slice(0, max);
  const rest = top.slice(max).reduce((a, r) => a + r.value, 0);
  if (rest > 0) shown.push({ label: t("explore.otherN", { n: top.length - max }), value: rest });
  const peak = Math.max(...shown.map((r) => r.value), 1);
  return (
    <ul className="space-y-1 text-xs">
      {shown.map((r) => (
        <li key={r.label} className="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-2">
          <span className="truncate">{r.href ? <Link className="hover:underline" href={r.href}>{r.label}</Link> : r.label}</span>
          <span className="h-3 rounded-sm bg-background">
            <span className="block h-3 rounded-sm" style={{ width: `${(r.value / peak) * 100}%`, background: "var(--series-1)" }} />
          </span>
          <span className="text-right tabular text-muted">{fmt.num(r.value)} · {fmt.pct((r.value / total) * 100, false)}</span>
        </li>
      ))}
    </ul>
  );
}

export async function FilterBar({ children, action }: { children: ReactNode; action: string }) {
  const { t } = await getI18n();
  return (
    <form action={action} method="get" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3">
      {children}
      <button type="submit" className="rounded-md bg-accent px-3 py-1.5 text-sm text-white">{t("explore.filter.apply")}</button>
      <Link href={action} className="py-1.5 text-sm text-muted hover:text-foreground">{t("explore.filter.reset")}</Link>
    </form>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs text-muted">{label}{children}</label>;
}
export const inputCls = "rounded-md border border-border bg-card px-2 py-1.5 text-sm text-foreground";

export async function Select({ name, value, options, placeholder }: { name: string; value?: string; options: (string | { value: string; label: string })[]; placeholder?: string }) {
  const { t } = await getI18n();
  return (
    <select name={name} defaultValue={value ?? ""} className={inputCls}>
      <option value="">{placeholder ?? t("explore.filter.all")}</option>
      {options.map((o) => {
        const v = typeof o === "string" ? o : o.value;
        const l = typeof o === "string" ? o : o.label;
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

export async function EmptyDb() {
  const { t } = await getI18n();
  return (
    <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted">
      {t("explore.emptyDb")}
    </div>
  );
}

export function ColorDot({ hex }: { hex?: string | null }) {
  if (!hex) return null;
  return <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border border-border align-middle" style={{ background: hex.startsWith("#") ? hex : `#${hex}` }} />;
}
