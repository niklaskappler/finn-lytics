"use client";
// Faceted filters for /cars: every dropdown only offers values that still give results together with
// the other selections (with counts). A selection that no longer fits is cleared. Changing a dropdown
// or checkbox applies the filter right away (GET form → shareable URL); the search field applies on Enter.
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/client";
import type { FacetCombo } from "@/lib/queries/explore";

type Key = "brand" | "model" | "fuel" | "cartype" | "label";
const KEYS: Key[] = ["brand", "model", "fuel", "cartype", "label"];
type Sel = Record<Key, string>;

const cls = "rounded-md border border-border bg-card px-2 py-1.5 text-sm text-foreground";

export default function CarFilters({
  combos, initial, q, avail, removed, hidden,
}: {
  combos: FacetCombo[]; initial: Partial<Sel>; q?: string; avail: boolean; removed: boolean; hidden: Record<string, string | undefined>;
}) {
  const { t, fmt } = useI18n();
  const formRef = useRef<HTMLFormElement>(null);
  const [sel, setSel] = useState<Sel>({ brand: "", model: "", fuel: "", cartype: "", label: "", ...Object.fromEntries(Object.entries(initial).filter(([, v]) => v)) } as Sel);
  const [onlyAvail, setOnlyAvail] = useState(avail);
  const [inclRemoved, setInclRemoved] = useState(removed);

  // combos visible under the checkbox state
  const base = useMemo(() => combos.filter((c) => (inclRemoved || c.live) && (!onlyAvail || (c.live && c.avail))), [combos, inclRemoved, onlyAvail]);

  // options of one facet = values present in combos that match all *other* selections
  const facets = useMemo(() => {
    const out = {} as Record<Key, { v: string; n: number }[]>;
    const all = {} as Record<Key, number>; // "Alle" = every match, also offers without a value (e.g. no label)
    for (const k of KEYS) {
      const m = new Map<string, number>();
      for (const c of base) {
        // brand → model is a hierarchy: the brand list ignores the chosen model (switching brand clears it)
        if (KEYS.some((o) => o !== k && !(k === "brand" && o === "model") && sel[o] && (c[o] ?? "") !== sel[o])) continue;
        all[k] = (all[k] ?? 0) + c.n;
        const v = c[k];
        if (v) m.set(v, (m.get(v) ?? 0) + c.n);
      }
      out[k] = [...m].map(([v, n]) => ({ v, n })).sort((a, b) => a.v.localeCompare(b.v, undefined, { sensitivity: "base" }));
    }
    return { out, all };
  }, [base, sel]);

  const options = facets.out;
  const total = useMemo(() => base.filter((c) => KEYS.every((k) => !sel[k] || (c[k] ?? "") === sel[k])).reduce((a, c) => a + c.n, 0), [base, sel]);

  const submit = () => requestAnimationFrame(() => formRef.current?.requestSubmit());

  const change = (k: Key, v: string) => {
    const next = { ...sel, [k]: v };
    // drop selections that no longer have any match (e.g. a model of another brand)
    for (const o of KEYS) {
      if (o === k || !next[o]) continue;
      const ok = base.some((c) => (c[o] ?? "") === next[o] && KEYS.every((x) => x === o || !next[x] || (c[x] ?? "") === next[x]));
      if (!ok) next[o] = "";
    }
    setSel(next);
    submit();
  };

  const labels: Record<Key, string> = {
    brand: t("explore.brand"), model: t("explore.model"), fuel: t("explore.fuel"), cartype: t("explore.type"), label: t("explore.label"),
  };
  const active = KEYS.some((k) => sel[k]) || q || onlyAvail || inclRemoved;

  return (
    <form ref={formRef} action="/cars" method="get" className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3">
      {KEYS.map((k) => (
        <label key={k} className="flex flex-col gap-1 text-xs text-muted">
          {labels[k]}
          <select name={k} value={sel[k]} onChange={(e) => change(k, e.target.value)} className={cls} disabled={!options[k].length && !sel[k]}>
            <option value="">{t("explore.filter.all")} ({fmt.num(facets.all[k] ?? 0)})</option>
            {sel[k] && !options[k].some((o) => o.v === sel[k]) && <option value={sel[k]}>{sel[k]} (0)</option>}
            {options[k].map((o) => <option key={o.v} value={o.v}>{o.v} ({fmt.num(o.n)})</option>)}
          </select>
        </label>
      ))}
      <label className="flex flex-col gap-1 text-xs text-muted">
        {t("explore.filter.search")}
        <input name="q" defaultValue={q} placeholder={t("explore.cars.searchPh")} className={cls} />
      </label>
      <label className="flex items-center gap-1 pb-2 text-xs">
        <input type="checkbox" name="avail" value="1" checked={onlyAvail} onChange={(e) => { setOnlyAvail(e.target.checked); submit(); }} /> {t("explore.cars.onlyAvail")}
      </label>
      <label className="flex items-center gap-1 pb-2 text-xs">
        <input type="checkbox" name="removed" value="1" checked={inclRemoved} onChange={(e) => { setInclRemoved(e.target.checked); submit(); }} /> {t("explore.cars.inclRemoved")}
      </label>
      {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <button type="submit" className="rounded-md bg-accent px-3 py-1.5 text-sm text-white">{t("explore.filter.apply")}</button>
      {active && <Link href="/cars" className="py-1.5 text-sm text-muted hover:text-foreground">{t("explore.filter.reset")}</Link>}
      <span className="ml-auto pb-2 text-xs text-muted tabular">{t("explore.cars.matches", { n: fmt.num(total) })}</span>
    </form>
  );
}
