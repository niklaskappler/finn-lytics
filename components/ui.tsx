// Small server-safe UI primitives shared by all pages.
import Link from "next/link";
import { isValidElement, type ReactNode } from "react";
import SortableTable, { type SortHead, type SortVal } from "./SortableTable";
import InfoTip from "./InfoTip";
import { Delta, EmptyText, StatDelta } from "./ui-client";

export { Delta, InfoTip };

export function PageHeader({ title, subtitle, actions, info }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; info?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}{info && <InfoTip id={info} />}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

/** `info` = glossary id → shows an ⓘ explanation next to the title. */
export function Card({ title, subtitle, children, className = "", actions, info }: { title?: ReactNode; subtitle?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; info?: string }) {
  return (
    <section className={`rounded-xl border border-border bg-card p-4 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold">{title}{info && <InfoTip id={info} />}</h2>}
            {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Tiny trend line (server-rendered SVG). null = no data → the line breaks, nothing is interpolated. */
export function Sparkline({ values, className = "" }: { values: (number | null | undefined)[]; className?: string }) {
  const pts = values.map((v) => (v == null || Number.isNaN(v) ? null : Number(v)));
  const nums = pts.filter((v): v is number => v != null);
  if (nums.length < 2) return null;
  const min = Math.min(...nums), max = Math.max(...nums), span = max - min || 1;
  const W = 100, H = 24, n = pts.length;
  let d = "";
  let pen = false;
  pts.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    const x = n === 1 ? W : (i / (n - 1)) * W, y = H - 2 - ((v - min) / span) * (H - 4);
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  });
  const li = pts.length - 1 - [...pts].reverse().findIndex((v) => v != null);
  const ly = H - 2 - (((pts[li] as number) - min) / span) * (H - 4);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`h-6 w-full overflow-visible text-accent ${className}`} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={(li / Math.max(1, n - 1)) * W} cy={ly} r={2} fill="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** KPI tile. Inside <Grid> the tiles form one connected strip (one container, hairline dividers). */
export function Stat({ label, value, hint, delta, deltaGoodWhenNegative = true, info, spark }: { label: ReactNode; value: ReactNode; hint?: ReactNode; delta?: number | null; deltaGoodWhenNegative?: boolean; info?: string; spark?: (number | null | undefined)[] }) {
  return (
    <div className="flex min-w-0 flex-col bg-card p-3 sm:p-4">
      <div className="text-xs text-muted">{label}{info && <InfoTip id={info} />}</div>
      <div className="mt-1 text-xl font-semibold tabular sm:text-2xl">{value}</div>
      <div className="mt-1 flex flex-wrap gap-x-2 text-xs">
        {delta != null && delta !== 0 && <StatDelta delta={delta} goodWhenNegative={deltaGoodWhenNegative} />}
        {hint && <span className="text-muted">{hint}</span>}
      </div>
      {spark && <div className="mt-auto pt-2"><Sparkline values={spark} /></div>}
    </div>
  );
}

/** KPI strip: one rounded container, tiles separated by 1px lines. */
export function Grid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 | 6 }) {
  const c = { 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-2 lg:grid-cols-4", 5: "md:grid-cols-3 lg:grid-cols-5", 6: "md:grid-cols-3 xl:grid-cols-6" }[cols];
  // hairlines = right/bottom shadow of each tile, clipped at the container edge → no stray lines/empty grey cells
  return <div className={`grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card [&>*]:shadow-[1px_1px_0_0_var(--border)] ${c}`}>{children}</div>;
}

/** Page zone without a box: heading + whitespace (avoids box-in-box layouts). */
export function Section({ title, subtitle, actions, children, id, info }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; info?: string }) {
  return (
    <section id={id} className="scroll-mt-16 space-y-3">
      {(title || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            {title && <h2 className="text-base font-semibold tracking-tight">{title}{info && <InfoTip id={info} />}</h2>}
            {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** URL tabs (?tab=key, other params kept). Server-rendered links: shareable, back button works. */
export function PageTabs({ tabs, active, base, params = {} }: { tabs: { key: string; label: ReactNode; count?: number }[]; active: string; base: string; params?: Record<string, string | undefined> }) {
  const href = (k: string) => {
    const q = new URLSearchParams();
    for (const [a, b] of Object.entries(params)) if (b && a !== "tab") q.set(a, b);
    if (k !== tabs[0].key) q.set("tab", k);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <nav className="no-scrollbar sticky top-0 z-20 -mx-1 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-1 backdrop-blur" aria-label="Tabs">
      {tabs.map((tb) => (
        <Link key={tb.key} href={href(tb.key)} scroll={false} aria-current={tb.key === active ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm ${tb.key === active ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"}`}>
          {tb.label}{tb.count != null && <span className="ml-1.5 rounded-full bg-card px-1.5 text-xs text-muted tabular">{tb.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/**
 * sort: value used when the header is clicked. Default: row[key] if it is a primitive,
 * otherwise the rendered cell's text (dates dd.mm.yyyy and numbers like "1.234 €" are recognised).
 * sortable: false for action columns.
 */
export type Column<T> = {
  key: string; label: ReactNode; align?: "left" | "right"; render?: (row: T) => ReactNode; info?: string;
  sort?: (row: T) => SortVal; sortable?: boolean;
};

/** plain text of a React node tree (server side; components that compute their own text yield "") */
function textOf(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (isValidElement(n)) {
    const p = n.props as { children?: ReactNode; v?: unknown; value?: unknown };
    if (p.children !== undefined) return textOf(p.children);
    if (typeof p.v === "number") return String(p.v); // <Delta v>, <ChangeTxt v>
    if (typeof p.value === "number") return String(p.value);
  }
  return "";
}

const DATE_RE = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}:\d{2}))?/;
const NUM_RE = /^[−+-]?\s?\d[\d.,\s]*(?:\s?(?:€|%|pp|T|d|Stk\.?|km))?(?:\s.*)?$/;
function sortValOf(text: string): SortVal {
  const t = text.replace(/\u00a0/g, " ").trim();
  if (!t || t === "–" || t === "-") return null;
  const d = DATE_RE.exec(t);
  if (d) return `${d[3]}-${d[2]}-${d[1]}${d[4] ? " " + d[4] : ""}`;
  if (NUM_RE.test(t)) {
    const m = /^[−+-]?\s?\d[\d.,]*/.exec(t.replace(/(\d)\s(?=\d{3}\b)/g, "$1"))![0].replace(/\s/g, "").replace("−", "-");
    // German format: '.' thousands, ',' decimal; English: ',' thousands
    const de = /,\d{1,2}$/.test(m) || /\.\d{3}(?:$|\.)/.test(m);
    const n = Number(de ? m.replace(/\./g, "").replace(",", ".") : m.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return t.toLowerCase();
}

export function Table<T extends Record<string, unknown>>({ rows, columns, empty, maxHeight, sortable = true }: { rows: T[]; columns: Column<T>[]; empty?: string; maxHeight?: number; sortable?: boolean }) {
  if (!rows.length) return <div className="py-6 text-center text-sm text-muted"><EmptyText text={empty} /></div>;
  const cells: ReactNode[][] = rows.map((r) => columns.map((c) => (c.render ? c.render(r) : String(r[c.key] ?? "–"))));
  const vals: SortVal[][] = rows.map((r, i) =>
    columns.map((c, j) => {
      if (c.sort) return c.sort(r);
      const v = r[c.key];
      if (typeof v === "number") return v;
      if (typeof v === "string" && !c.render) return sortValOf(v);
      if (typeof v === "string" && c.key !== "car_id") return sortValOf(v);
      return sortValOf(textOf(cells[i][j]));
    }),
  );
  const heads: SortHead[] = columns.map((c, j) => {
    const col = vals.map((v) => v[j]).filter((v) => v !== null && v !== "");
    const distinct = new Set(col).size;
    return {
      key: c.key, label: c.label, align: c.align,
      extra: c.info ? <InfoTip id={c.info} align={c.align === "right" ? "right" : "left"} /> : undefined,
      sortable: sortable && c.sortable !== false && rows.length > 1 && distinct > 1,
      numeric: col.length > 0 && col.every((v) => typeof v === "number"),
    };
  });
  return <SortableTable heads={heads} cells={cells} vals={vals} maxHeight={maxHeight} />;
}

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "up" | "down" }) {
  const t = { neutral: "bg-background text-muted", accent: "bg-accent/15 text-accent", up: "bg-up/15 text-up", down: "bg-down/15 text-down" }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${t}`}>{children}</span>;
}

/** canonical offer URL /brands/<brand>/<model>/<uid>; without brand/model /cars/<uid> (redirects there) */
export const carHref = (carId: string, brand?: string | null, model?: string | null) =>
  brand && model
    ? `/brands/${encodeURIComponent(brand)}/${encodeURIComponent(model)}/${encodeURIComponent(carId)}`
    : `/cars/${encodeURIComponent(carId)}`;
export const brandHref = (brand: string) => `/brands/${encodeURIComponent(brand)}`;
export const modelHref = (brand: string, model: string) => `/brands/${encodeURIComponent(brand)}/${encodeURIComponent(model)}`;

/** imagin.studio renders on demand: ask for a small width for previews */
export function thumbUrl(url: string, width = 240): string {
  if (!/imagin\.studio/.test(url)) return url;
  return /[?&]width=\d+/.test(url) ? url.replace(/([?&]width=)\d+/, `$1${width}`) : `${url}&width=${width}`;
}

/** small lazy-loaded preview of an offer picture (picture / color_list.picture_front_url from the API) */
export function Thumb({ src, alt = "", className = "h-9 w-16" }: { src?: string | null; alt?: string; className?: string }) {
  if (!src) return <span className={`inline-block shrink-0 rounded bg-background ${className}`} aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={thumbUrl(src)} alt={alt} loading="lazy" decoding="async" className={`inline-block shrink-0 rounded bg-background object-contain ${className}`} />;
}

export function CarLink({ id, children }: { id: string; children?: ReactNode }) {
  return <Link className="text-accent hover:underline" href={carHref(id)}>{children ?? id}</Link>;
}
