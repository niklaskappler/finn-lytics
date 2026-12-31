"use client";
// Expandable catalogue: model › base model › variant (uid). Data comes from lib/queries/catalog.ts.
import DpPrice from "@/components/explore/DpPrice";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n/client";
import type { BaseModel, ModelNode, Variant } from "@/lib/queries/catalog";

const enc = encodeURIComponent;
const modelUrl = (b: string, m: string) => `/brands/${enc(b)}/${enc(m)}`;
const carUrl = (b: string, m: string, id: string) => `${modelUrl(b, m)}/${enc(id)}`;

function thumb(url: string | null, width = 240) {
  if (!url) return null;
  if (!/imagin\.studio/.test(url)) return url;
  return /[?&]width=\d+/.test(url) ? url.replace(/([?&]width=)\d+/, `$1${width}`) : `${url}&width=${width}`;
}

type SortKey = "name" | "price" | "offers" | "units" | "date";
type Mode = "group" | "flat";
const MODE_KEY = "catalog-mode";
const HIDE_KEY = "catalog-hide-unavailable";
/** orderable right now: listed and units in stock */
const isAvail = (v: Variant) => v.live && (v.availability ?? 0) > 0;

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>
      <path d="M7 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function CatalogTree({
  models, expand = "none", showBrand = true,
}: { models: ModelNode[]; expand?: "none" | "models" | "all"; showBrand?: boolean }) {
  const { t, fmt } = useI18n();
  const mKey = (m: ModelNode) => `${m.brand}\u0001${m.model}`;
  const bKey = (m: ModelNode, b: BaseModel) => `${mKey(m)}\u0002${b.key}`;
  const [open, setOpen] = useState<Set<string>>(() => {
    const s = new Set<string>();
    if (expand !== "none") for (const m of models) {
      s.add(mKey(m));
      if (expand === "all") for (const b of m.bases) s.add(bKey(m, b));
    }
    return s;
  });
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "name", dir: 1 });
  // grouped (accordion) or every variant as its own row; remembered per browser
  const [mode, setModeState] = useState<Mode>("group");
  useEffect(() => {
    const m = localStorage.getItem(MODE_KEY);
    if (m === "flat" || m === "group") setModeState(m);
  }, []);
  const [hide, setHideState] = useState(false);
  useEffect(() => {
    if (localStorage.getItem(HIDE_KEY) === "1") setHideState(true);
  }, []);
  const setHide = (h: boolean) => {
    setHideState(h);
    localStorage.setItem(HIDE_KEY, h ? "1" : "0");
  };
  const setMode = (m: Mode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
    if (m === "flat" && sort.k === "offers") setSort({ k: "price", dir: 1 });
  };

  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const expandAll = () => setOpen(new Set(models.flatMap((m) => [mKey(m), ...m.bases.map((b) => bKey(m, b))])));
  const collapseAll = () => setOpen(new Set());

  const sorted = useMemo(() => {
    const val = (x: { price: number | null; offers: number; units: number }, k: SortKey) =>
      k === "price" ? x.price : k === "offers" ? x.offers : x.units;
    const cmp = <T extends { price: number | null; offers: number; units: number }>(a: T, b: T, name: (x: T) => string) => {
      if (sort.k === "name") return name(a).localeCompare(name(b), undefined, { numeric: true }) * sort.dir;
      const x = val(a, sort.k), y = val(b, sort.k);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      return (x - y) * sort.dir;
    };
    const visible = hide
      ? models
          .map((m) => ({ ...m, bases: m.bases.map((b) => ({ ...b, variants: b.variants.filter(isAvail) })).filter((b) => b.variants.length) }))
          .filter((m) => m.bases.length)
      : models;
    return visible
      .map((m) => ({ ...m, bases: sort.k === "name" ? m.bases : [...m.bases].sort((a, b) => cmp(a, b, (x) => x.trim ?? "")) }))
      .sort((a, b) => cmp(a, b, (x) => `${x.brand} ${x.model}`));
  }, [models, sort, hide]);

  const flat = useMemo(() => {
    const rows = models.flatMap((m) => m.bases.flatMap((b) => b.variants.map((v) => ({ m, b, v })))).filter((r) => !hide || isAvail(r.v));
    const name = (r: (typeof rows)[number]) => `${r.m.brand} ${r.m.model} ${r.b.trim ?? ""} ${r.b.equipment_line ?? ""} ${r.v.color ?? ""}`;
    const val = (r: (typeof rows)[number]): number | string | null =>
      sort.k === "price" ? r.v.price : sort.k === "units" ? r.v.availability : sort.k === "date" ? r.v.available_from : null;
    return rows.sort((a, c) => {
      // orderable first (listed and in stock), whatever the sort column and direction
      if (isAvail(a.v) !== isAvail(c.v)) return isAvail(a.v) ? -1 : 1;
      if (a.v.live !== c.v.live) return a.v.live ? -1 : 1;
      if (sort.k === "name" || sort.k === "offers") return name(a).localeCompare(name(c), undefined, { numeric: true }) * sort.dir;
      const x = val(a), y = val(c);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return d * sort.dir || (a.v.price ?? 1e9) - (c.v.price ?? 1e9);
    });
  }, [models, sort, hide]);

  const head = (k: SortKey, label: string, right = false) => {
    const active = sort.k === k;
    return (
      <th aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : undefined} className={`px-2 py-2 font-medium ${right ? "text-right" : ""}`}>
        <button
          type="button"
          className={`hover:text-foreground ${active ? "text-foreground" : ""}`}
          onClick={() => setSort((s) => (s.k === k ? { k, dir: (s.dir * -1) as 1 | -1 } : { k, dir: k === "name" || k === "price" ? 1 : -1 }))}
        >
          {label}{active ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
        </button>
      </th>
    );
  };

  // counts follow the "only available" filter (what is listed below)
  const nVariants = hide ? sorted.reduce((a, m) => a + m.bases.reduce((x, b) => x + b.variants.length, 0), 0) : models.reduce((a, m) => a + m.offers, 0);
  const nBases = sorted.reduce((a, m) => a + m.bases.length, 0);

  if (!models.length) return <div className="py-6 text-center text-sm text-muted">{t("explore.tree.empty")}</div>;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span className="flex flex-wrap items-center gap-3">
          <span role="group" aria-label={t("explore.tree.mode")} className="inline-flex overflow-hidden rounded-md border border-border">
            {(["group", "flat"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`px-2.5 py-1 ${mode === m ? "bg-accent text-white" : "bg-card hover:bg-background hover:text-foreground"}`}
              >
                {t(`explore.tree.mode.${m}`)}
              </button>
            ))}
          </span>
          <label className="flex cursor-pointer items-center gap-1.5 hover:text-foreground">
            <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} className="accent-[var(--accent)]" />
            {t("explore.tree.hideUnavailable")}
          </label>
          <span>{t("explore.tree.counts", { m: fmt.num(sorted.length), b: fmt.num(nBases), v: fmt.num(nVariants) })}</span>
        </span>
        {mode === "group" && (
          <span className="flex gap-3">
            <button type="button" className="hover:text-foreground" onClick={expandAll}>{t("explore.tree.expandAll")}</button>
            <button type="button" className="hover:text-foreground" onClick={collapseAll}>{t("explore.tree.collapseAll")}</button>
          </span>
        )}
      </div>
      {mode === "flat" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b border-border text-left text-xs text-muted">
                {head("name", t("explore.offer"))}
                <th className="hidden px-2 py-2 font-medium md:table-cell">{t("explore.fuel")}</th>
                <th className="hidden px-2 py-2 text-right font-medium md:table-cell">{t("explore.tree.power")}</th>
                {head("price", t("explore.abPrice"), true)}
                {head("units", t("explore.available"), true)}
                {head("date", t("explore.tree.from"))}
              </tr>
            </thead>
            <tbody>
              {flat.map(({ m, b, v }) => <FlatRow key={v.car_id} m={m} b={b} v={v} showBrand={showBrand} />)}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border text-left text-xs text-muted">
              <th className="w-8" />
              {head("name", showBrand ? t("explore.tree.brandModel") : t("explore.tree.model"))}
              <th className="hidden px-2 py-2 font-medium md:table-cell">{t("explore.fuel")}</th>
              <th className="hidden px-2 py-2 text-right font-medium md:table-cell">{t("explore.tree.power")}</th>
              {head("price", t("explore.abPrice"), true)}
              {head("offers", t("explore.tree.variants"), true)}
              {head("units", t("explore.available"), true)}
              <th className="hidden px-2 py-2 font-medium lg:table-cell">{t("explore.tree.from")}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((m) => {
              const mk = mKey(m);
              const mOpen = open.has(mk);
              return [
                <tr key={mk} className={`cursor-pointer border-b border-border/60 hover:bg-background/60 ${m.live ? "" : "opacity-60"}`} onClick={() => toggle(mk)}>
                  <td className="px-2 py-3 text-muted">
                    <button type="button" aria-expanded={mOpen} aria-label={`${m.brand} ${m.model}`} onClick={(e) => { e.stopPropagation(); toggle(mk); }} className="rounded p-0.5 hover:text-foreground"><Chevron open={mOpen} /></button>
                  </td>
                  <td className="px-2 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      {showBrand && <span className="text-muted">{m.brand}</span>}
                      <Link href={modelUrl(m.brand, m.model)} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{m.model}</Link>
                      <GroupStatus variants={m.bases.flatMap((b) => b.variants)} />
                    </div>
                    {m.fromTrim && <div className="text-xs text-muted">{t("explore.tree.fromTrim", { v: m.fromTrim })}</div>}
                  </td>
                  <td className="hidden px-2 py-3 text-muted md:table-cell">{m.fuels.join(", ") || "–"}</td>
                  <td className="hidden px-2 py-3 text-right text-muted md:table-cell">–</td>
                  <td className="whitespace-nowrap px-2 py-3 text-right font-medium tabular">{m.price != null ? t("explore.tree.fromPrice", { v: fmt.eur(m.price) }) : "–"}<div><DpPrice dp={m.dp} /></div></td>
                  <td className="whitespace-nowrap px-2 py-3 text-right tabular text-muted">{t("explore.tree.basesVariants", { b: m.bases.length, v: m.live || m.offers })}</td>
                  <td className="px-2 py-3 text-right tabular">{fmt.num(m.units)}</td>
                  <td className="hidden px-2 py-3 lg:table-cell" />
                </tr>,
                ...(mOpen ? m.bases.flatMap((b) => {
                  const bk = bKey(m, b);
                  const bOpen = open.has(bk);
                  const earliest = b.variants.filter((v) => v.live && v.available_from).map((v) => v.available_from!).sort()[0];
                  return [
                    <tr key={bk} className={`cursor-pointer border-b border-border/60 bg-background/40 hover:bg-background/80 ${b.live ? "" : "opacity-60"}`} onClick={() => toggle(bk)}>
                      <td className="border-l-2 border-accent/60 px-2 py-2.5 pl-4 text-muted">
                        <button type="button" aria-expanded={bOpen} aria-label={b.trim ?? ""} onClick={(e) => { e.stopPropagation(); toggle(bk); }} className="rounded p-0.5 hover:text-foreground"><Chevron open={bOpen} /></button>
                      </td>
                      <td className="px-2 py-2.5 pl-4">
                        <Link href={`${modelUrl(m.brand, m.model)}/config/${enc(b.config_id)}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{[b.trim, b.equipment_line].filter(Boolean).join(" · ") || t("explore.tree.standard")}</Link>
                        <span className="ml-2"><GroupStatus variants={b.variants} /></span>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
                          <span>{[b.model_year, b.gearshift].filter(Boolean).join(" · ")}</span>
                          <Diffs b={b} href={`${modelUrl(m.brand, m.model)}/config/${enc(b.config_id)}`} />
                        </div>
                      </td>
                      <td className="hidden px-2 py-2.5 md:table-cell">{b.fuel ?? "–"}</td>
                      <td className="hidden whitespace-nowrap px-2 py-2.5 text-right tabular md:table-cell">{b.power ? t("explore.hp", { v: b.power }) : "–"}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-medium tabular">{b.price != null ? t("explore.tree.fromPrice", { v: fmt.eur(b.price) }) : "–"}<div><DpPrice dp={b.dp} /></div></td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular text-muted">{t("explore.tree.nVariants", { n: b.live || b.offers })}</td>
                      <td className="px-2 py-2.5 text-right tabular">{fmt.num(b.units)}</td>
                      <td className="hidden whitespace-nowrap px-2 py-2.5 text-xs text-muted lg:table-cell">{earliest ? fmt.date(earliest) : ""}</td>
                    </tr>,
                    ...(bOpen ? b.variants.map((v) => <VariantRow key={v.car_id} v={v} m={m} />) : []),
                  ];
                }) : []),
              ];
            })}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}

/** what distinguishes this FINN card from the other cards of the same trim, plus its id */
/** shown on a group header (model / configuration) when none of its colours can be ordered */
function GroupStatus({ variants }: { variants: Variant[] }) {
  const { t, fmt } = useI18n();
  if (!variants.length || variants.some(isAvail)) return null;
  if (variants.some((v) => v.live)) return <span className="rounded-full bg-background px-1.5 text-xs font-normal text-muted">{t("explore.tree.soldOut")}</span>;
  const last = variants.map((v) => v.last_seen).sort().at(-1)!;
  return <span className="rounded-full bg-up/15 px-1.5 text-xs font-normal text-up">{t("explore.tree.allRemoved", { d: fmt.date(last.slice(0, 10)) })}</span>;
}

function Diffs({ b, withId = true, href }: { b: BaseModel; withId?: boolean; href?: string }) {
  const { t } = useI18n();
  return (
    <>
      {b.diffs.map((d) => <span key={d} className="rounded-full bg-accent/10 px-1.5 text-accent">{d}</span>)}
      {withId && href && <Link href={href} onClick={(e) => e.stopPropagation()} className="text-accent hover:underline">{t("explore.tree.stats")}</Link>}
    </>
  );
}

function VariantText({ v, m }: { v: Variant; m: ModelNode }) {
  const { t, fmt } = useI18n();
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
      <span className="font-mono">uid {v.car_id}</span>
      {v.label && <span className="rounded-full bg-accent/15 px-1.5 text-accent">{v.label}</span>}
      {v.shown_as && <span className="rounded-full bg-card px-1.5">{t("explore.colorOption")}</span>}
      {!v.live && <span className="rounded-full bg-up/15 px-1.5 text-up">{t("explore.removedOn", { d: fmt.date(v.last_seen.slice(0, 10)) })}</span>}
      <span className="sr-only">{m.brand} {m.model}</span>
    </span>
  );
}

function FlatRow({ m, b, v, showBrand }: { m: ModelNode; b: BaseModel; v: Variant; showBrand: boolean }) {
  const { t, fmt } = useI18n();
  const src = thumb(v.picture);
  return (
    <tr className={`border-b border-border/60 hover:bg-background/60 ${v.live ? "" : "opacity-60"}`}>
      <td className="px-2 py-2">
        <Link href={carUrl(m.brand, m.model, v.car_id)} className="group flex items-center gap-3">
          {src
            ? // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={`${m.brand} ${m.model} ${v.color ?? ""}`} loading="lazy" decoding="async" className="h-9 w-16 shrink-0 rounded bg-background object-contain" />
            : <span className="h-9 w-16 shrink-0 rounded bg-background" aria-hidden />}
          <span className="min-w-0">
            <span className="block">
              {showBrand && <span className="text-muted">{m.brand} </span>}
              <span className="font-medium">{m.model}</span>
              <span className="text-muted"> · {[b.trim, b.equipment_line, b.model_year].filter(Boolean).join(" · ")}</span>
            </span>
            {b.diffs.length > 0 && <span className="flex flex-wrap gap-1 text-xs"><Diffs b={b} withId={false} /></span>}
            <span className="flex items-center gap-1.5 text-accent group-hover:underline">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-border" style={{ background: v.color_hex ?? "transparent" }} />
              {v.color ?? v.slug ?? v.car_id}
            </span>
            <VariantText v={v} m={m} />
          </span>
        </Link>
      </td>
      <td className="hidden px-2 py-2 md:table-cell">{b.fuel ?? "–"}</td>
      <td className="hidden whitespace-nowrap px-2 py-2 text-right tabular md:table-cell">{b.power ? t("explore.hp", { v: b.power }) : "–"}</td>
      <td className="whitespace-nowrap px-2 py-2 text-right tabular">
        <span className="font-medium">{fmt.eur(v.price)}</span>
        {v.price_net != null && <div className="text-xs text-muted">{t("explore.net")} {fmt.eur(v.price_net)}</div>}
        <div><DpPrice dp={v.dp} /></div>
      </td>
      <td className="px-2 py-2 text-right tabular">{fmt.num(v.availability)}</td>
      <td className="whitespace-nowrap px-2 py-2 text-xs text-muted">
        {v.available_from ? fmt.date(v.available_from) : "–"}
        {v.lead_days != null && v.live && <span> ({t("explore.car.days", { n: v.lead_days })})</span>}
      </td>
    </tr>
  );
}

function VariantRow({ v, m }: { v: Variant; m: ModelNode }) {
  const { t, fmt } = useI18n();
  const href = carUrl(m.brand, m.model, v.car_id);
  const src = thumb(v.picture);
  return (
    <tr className={`border-b border-border/60 bg-background/70 hover:bg-background ${v.live ? "" : "opacity-60"}`}>
      <td className="border-l-2 border-accent/60 px-2 py-2 pl-6" />
      <td className="px-2 py-2 pl-8">
        <Link href={href} className="group flex items-center gap-3">
          {src
            ? // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={`${m.brand} ${m.model} ${v.color ?? ""}`} loading="lazy" decoding="async" className="h-9 w-16 shrink-0 rounded bg-card object-contain" />
            : <span className="h-9 w-16 shrink-0 rounded bg-card" aria-hidden />}
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-1.5 text-accent group-hover:underline">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-border" style={{ background: v.color_hex ?? "transparent" }} />
              {v.color ?? v.slug ?? v.car_id}
            </span>
            <VariantText v={v} m={m} />
          </span>
        </Link>
      </td>
      <td className="hidden md:table-cell" />
      <td className="hidden md:table-cell" />
      <td className="whitespace-nowrap px-2 py-2 text-right tabular">
        {fmt.eur(v.price)}
        {v.price_net != null && <div className="text-xs text-muted">{t("explore.net")} {fmt.eur(v.price_net)}</div>}
        <div><DpPrice dp={v.dp} /></div>
      </td>
      <td className="px-2 py-2" />
      <td className="px-2 py-2 text-right tabular">{fmt.num(v.availability)}</td>
      <td className="hidden whitespace-nowrap px-2 py-2 text-xs text-muted lg:table-cell">
        {v.available_from ? fmt.date(v.available_from) : "–"}
        {v.lead_days != null && v.live && <span> ({t("explore.car.days", { n: v.lead_days })})</span>}
      </td>
    </tr>
  );
}
