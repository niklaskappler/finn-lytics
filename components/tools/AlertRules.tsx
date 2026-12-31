"use client";
// Alert rules: form (create/edit) with live preview of matching historic events, rule list.
import { useEffect, useMemo, useState } from "react";
import { EVENT_TYPES } from "@/lib/events";
import { CarLink, InfoTip } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import type { TFunction } from "@/lib/i18n/config";
import type { Formatters } from "@/lib/i18n/format";
import type { AlertRule, PreviewEvent } from "./lib/alerts";
import { apiError, describe, typeLabel, type ApiError } from "./lib/i18n";

type CarOpt = { car_id: string; brand: string | null; model: string | null; trim_name: string | null; color: string | null; fuel: string | null };
type Form = {
  name: string; event_types: string[]; brand: string; model: string; car_id: string; fuel: string;
  direction: "any" | "down" | "up"; min_pct: string; max_price: string; notify_macos: boolean; enabled: boolean;
};
type Preview = { count: number; since: string | null; until: string | null; days: number; byType: { type: string; n: number }[]; sample: PreviewEvent[] } | ApiError;

const EMPTY: Form = { name: "", event_types: ["price_change"], brand: "", model: "", car_id: "", fuel: "", direction: "down", min_pct: "", max_price: "", notify_macos: true, enabled: true };
const GROUPS = ["price", "catalogue", "stock", "other"] as const;

const toForm = (r: AlertRule): Form => ({
  name: r.name, event_types: r.event_types.split(",").filter(Boolean), brand: r.brand ?? "", model: r.model ?? "", car_id: r.car_id ?? "",
  fuel: r.fuel ?? "", direction: r.direction ?? "any", min_pct: r.min_pct == null ? "" : String(r.min_pct),
  max_price: r.max_price == null ? "" : String(r.max_price), notify_macos: !!r.notify_macos, enabled: !!r.enabled,
});
const toPayload = (f: Form) => ({ ...f, min_pct: f.min_pct === "" ? null : Number(f.min_pct), max_price: f.max_price === "" ? null : Number(f.max_price) });

export function ruleSummary(r: AlertRule, t: TFunction, fmt: Formatters) {
  const parts: string[] = [r.event_types.split(",").map((x) => typeLabel(x, t)).join(", ")];
  const scope = r.car_id ?? [r.brand, r.model].filter(Boolean).join(" ");
  if (scope) parts.push(scope);
  if (r.fuel) parts.push(r.fuel);
  if (r.direction) parts.push(r.direction === "down" ? t("tools.rules.downOnly") : t("tools.rules.upOnly"));
  if (r.min_pct != null) parts.push(`|Δ| ≥ ${fmt.pct(r.min_pct, false)}`);
  if (r.max_price != null) parts.push(`≤ ${fmt.eur(r.max_price)}`);
  return parts.join(" · ");
}

export default function AlertRules({ initialRules, cars, brands, fuels }: { initialRules: AlertRule[]; cars: CarOpt[]; brands: string[]; fuels: string[] }) {
  const [rules, setRules] = useState(initialRules);
  const [form, setForm] = useState<Form>(EMPTY);
  const [editId, setEditId] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { t, fmt } = useI18n();

  const models = useMemo(
    () => [...new Set(cars.filter((c) => !form.brand || c.brand === form.brand).map((c) => c.model).filter((m): m is string => !!m))].sort((a, b) => a.localeCompare(b)),
    [cars, form.brand],
  );
  const offers = useMemo(
    () => (form.brand || form.model ? cars.filter((c) => (!form.brand || c.brand === form.brand) && (!form.model || c.model === form.model)) : []),
    [cars, form.brand, form.model],
  );

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  // live preview (debounced)
  useEffect(() => {
    if (!form.event_types.length) { setPreview(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await fetch("/api/alerts/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...toPayload(form), name: form.name || "preview", days: 30 }) });
        setPreview(await r.json());
      } catch (e) {
        setPreview({ error: String(e) });
      }
    }, 400);
    return () => clearTimeout(t);
  }, [form]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch(editId ? `/api/alerts/rules/${editId}` : "/api/alerts/rules", {
        method: editId ? "PUT" : "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(toPayload(form)),
      });
      const j = await r.json();
      if (j.error) { setMsg(apiError(j, t)); return; }
      const rule = j as AlertRule;
      setRules((list) => (editId ? list.map((x) => (x.id === rule.id ? rule : x)) : [...list, rule]));
      setMsg(editId ? t("tools.rules.updated", { name: rule.name }) : t("tools.rules.created", { name: rule.name }));
      setEditId(null);
      setForm(EMPTY);
    } finally {
      setSaving(false);
    }
  }
  async function toggle(r: AlertRule) {
    const res = await fetch(`/api/alerts/rules/${r.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: !r.enabled }) });
    const j = await res.json();
    if (!j.error) setRules((list) => list.map((x) => (x.id === r.id ? j : x)));
  }
  async function remove(r: AlertRule) {
    if (!window.confirm(t("tools.rules.confirmDelete", { name: r.name }))) return;
    await fetch(`/api/alerts/rules/${r.id}`, { method: "DELETE" });
    setRules((list) => list.filter((x) => x.id !== r.id));
    if (editId === r.id) { setEditId(null); setForm(EMPTY); }
  }

  const inp = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm";
  const lbl = "mb-1 block text-xs text-muted";
  const hasNumericType = form.event_types.some((t) => t === "price_change" || t === "msrp_change");

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">{editId ? t("tools.rules.edit") : t("tools.rules.new")}</h2>
          {editId && <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => { setEditId(null); setForm(EMPTY); }}>{t("tools.rules.cancelEdit")}</button>}
        </div>
        <div>
          <label className={lbl}>{t("tools.rules.name")}</label>
          <input className={inp} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={t("tools.rules.namePh")} required />
        </div>
        <div>
          <label className={lbl}>{t("tools.rules.eventTypes")}</label>
          <div className="space-y-1.5">
            {GROUPS.map((g) => (
              <div key={g} className="flex flex-wrap items-center gap-1.5">
                <span className="w-20 text-xs text-muted">{t(`tools.rules.group.${g}`)}</span>
                {EVENT_TYPES.filter((et) => et.group === g).map((et) => {
                  const on = form.event_types.includes(et.type);
                  return (
                    <button
                      key={et.type}
                      type="button"
                      onClick={() => set("event_types", on ? form.event_types.filter((x) => x !== et.type) : [...form.event_types, et.type])}
                      className={`rounded-full border px-2 py-0.5 text-xs ${on ? "border-accent bg-accent/15 text-accent" : "border-border text-muted hover:text-foreground"}`}
                      title={et.type}
                    >
                      {typeLabel(et.type, t)}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {(form.event_types.includes("model_added") || form.event_types.includes("brand_added")) && (
            <p className="mt-1.5 text-xs text-muted">{t("tools.rules.relistNote")}<InfoTip id="relisting" /></p>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className={lbl}>{t("tools.rules.brand")}</label>
            <select className={inp} value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value, model: "", car_id: "" }))}>
              <option value="">{t("tools.rules.anyBrand")}</option>
              {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>{t("tools.rules.model")}</label>
            <select className={inp} value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value, car_id: "" }))}>
              <option value="">{t("tools.rules.anyModel")}</option>
              {models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={lbl}>{t("tools.rules.offer")} {offers.length ? `(${fmt.num(offers.length)})` : t("tools.rules.offerPickFirst")}</label>
            <select className={inp} value={form.car_id} onChange={(e) => set("car_id", e.target.value)} disabled={!offers.length && !form.car_id}>
              <option value="">{t("tools.rules.anyOffer")}</option>
              {form.car_id && !offers.some((o) => o.car_id === form.car_id) && <option value={form.car_id}>{form.car_id}</option>}
              {offers.map((o) => (
                <option key={o.car_id} value={o.car_id}>{[o.model, o.trim_name, o.color].filter(Boolean).join(" · ")} — {o.car_id}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={lbl}>{t("tools.rules.fuel")}</label>
            <select className={inp} value={form.fuel} onChange={(e) => set("fuel", e.target.value)}>
              <option value="">{t("tools.rules.anyFuel")}</option>
              {fuels.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <div>
            <label className={lbl}>{t("tools.rules.direction")} {hasNumericType ? "" : t("tools.rules.directionOnly")}</label>
            <div className="flex gap-1">
              {(["down", "up", "any"] as const).map((d) => (
                <button key={d} type="button" onClick={() => set("direction", d)}
                  className={`flex-1 rounded-md border px-2 py-1.5 text-sm ${form.direction === d ? "border-accent bg-accent/15 text-accent" : "border-border text-muted"}`}>
                  {t(`tools.rules.dir.${d}`)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className={lbl}>{t("tools.rules.minPct")}<InfoTip id="price_movers" /></label>
            <input className={inp} type="number" step="0.1" min="0" value={form.min_pct} onChange={(e) => set("min_pct", e.target.value)} placeholder={t("tools.rules.minPctPh")} />
          </div>
          <div>
            <label className={lbl}>{t("tools.rules.maxPrice")}<InfoTip id="ab_price" /></label>
            <input className={inp} type="number" step="1" min="0" value={form.max_price} onChange={(e) => set("max_price", e.target.value)} placeholder={t("tools.rules.maxPricePh")} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.notify_macos} onChange={(e) => set("notify_macos", e.target.checked)} /> {t("tools.rules.notify")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} /> {t("tools.rules.enabled")}</label>
          <div className="ml-auto flex items-center gap-3">
            {msg && <span className="text-xs text-muted">{msg}</span>}
            <button type="submit" disabled={saving} className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">{editId ? t("tools.rules.update") : t("tools.rules.create")}</button>
          </div>
        </div>
        <PreviewBox preview={preview} />
      </form>

      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">{t("tools.rules.list", { n: rules.length })}</h2>
        {rules.length ? (
          <ul className="divide-y divide-border">
            {rules.map((r) => (
              <li key={r.id} className={`flex items-start gap-3 py-2.5 ${r.enabled ? "" : "opacity-55"} ${editId === r.id ? "rounded-md bg-accent/5" : ""}`}>
                <button onClick={() => toggle(r)} title={r.enabled ? t("tools.rules.disable") : t("tools.rules.enable")}
                  className={`mt-0.5 h-5 w-9 shrink-0 rounded-full p-0.5 transition ${r.enabled ? "bg-accent" : "bg-border"}`}>
                  <span className={`block h-4 w-4 rounded-full bg-white transition ${r.enabled ? "translate-x-4" : ""}`} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{r.name} {r.notify_macos ? <span className="ml-1 rounded bg-background px-1.5 py-0.5 text-[10px] font-normal text-muted" title={t("tools.rules.notifyTitle")}>{t("tools.rules.notifyBadge")}</span> : null}</div>
                  <div className="text-xs text-muted">{ruleSummary(r, t, fmt)}</div>
                </div>
                <div className="flex shrink-0 gap-2 text-xs">
                  <button className="text-accent hover:underline" onClick={() => { setEditId(r.id); setForm(toForm(r)); setMsg(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("tools.rules.editLink")}</button>
                  <button className="text-up hover:underline" onClick={() => remove(r)}>{t("tools.rules.deleteLink")}</button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("tools.rules.none")}</p>
        )}
      </section>
    </div>
  );
}

function PreviewBox({ preview }: { preview: Preview | null }) {
  const { t, fmt } = useI18n();
  if (!preview) return null;
  if ("error" in preview) return <div className="rounded-md bg-up/10 p-3 text-xs text-up">{apiError(preview, t)}</div>;
  return (
    <div className="rounded-md border border-border bg-background p-3">
      <div className="text-sm">
        {t("tools.rules.preview")} <b className="tabular">{fmt.num(preview.count)}</b> {t("tools.rules.previewMatched", { n: preview.count })}
        <span className="text-muted"> {preview.since ? t("tools.rules.previewRange", { since: fmt.date(preview.since), until: fmt.date(preview.until), days: preview.days }) : t("tools.rules.previewNoEvents")}</span>
      </div>
      {preview.byType.length > 0 && (
        <div className="mt-1 text-xs text-muted">{preview.byType.map((x) => `${typeLabel(x.type, t)}: ${fmt.num(x.n)}`).join(" · ")}</div>
      )}
      {preview.sample.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {preview.sample.map((e) => {
            const d = describe(e, t);
            const tone = d.tone === "up" ? "text-up" : d.tone === "down" ? "text-down" : d.tone === "accent" ? "text-accent" : "text-muted";
            return (
              <li key={e.id} className="flex gap-2">
                <span className="shrink-0 tabular text-muted">{fmt.date(e.ts)}</span>
                <span className={`shrink-0 ${tone}`}>{d.icon}</span>
                <span className="min-w-0 truncate">{e.car_id ? <CarLink id={e.car_id}>{d.title}</CarLink> : d.title}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
