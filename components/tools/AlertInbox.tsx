"use client";
// Alert inbox: hits newest first, unread highlighted, mark read / unread / all read.
import { useState } from "react";
import Link from "next/link";
import { carHref, brandHref, modelHref } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import type { AlertHit } from "./lib/alerts";
import { describe, typeLabel } from "./lib/i18n";

export default function AlertInbox({ initialHits, initialUnread }: { initialHits: AlertHit[]; initialUnread: number }) {
  const [hits, setHits] = useState(initialHits);
  const [unread, setUnread] = useState(initialUnread);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const { t, fmt, locale } = useI18n();
  // The stored message is German. In other languages re-describe the referenced event if it still exists.
  const title = (h: AlertHit) => {
    if (locale !== "de" && h.event) return describe(h.event, t).title;
    return h.message ?? (h.type ? typeLabel(h.type, t) : "–");
  };

  async function post(payload: object) {
    const r = await fetch("/api/alerts/hits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (typeof j.unread === "number") setUnread(j.unread);
    return j;
  }
  async function setRead(h: AlertHit, read: boolean) {
    setHits((list) => list.map((x) => (x.id === h.id ? { ...x, read: read ? 1 : 0 } : x)));
    await post({ action: read ? "read" : "unread", ids: [h.id] });
  }
  async function allRead() {
    setHits((list) => list.map((x) => ({ ...x, read: 1 })));
    await post({ action: "read_all" });
  }
  async function reload() {
    const r = await fetch("/api/alerts/hits?limit=500", { cache: "no-store" });
    const j = await r.json();
    setHits(j.hits);
    setUnread(j.unread);
  }

  const shown = onlyUnread ? hits.filter((h) => !h.read) : hits;

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {t("tools.inbox.title")}
          {unread > 0 && <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-white tabular">{t("tools.inbox.unreadBadge", { count: fmt.num(unread) })}</span>}
        </h2>
        <div className="flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> {t("tools.inbox.onlyUnread")}</label>
          <button onClick={reload} className="rounded-md border border-border px-2.5 py-1 hover:bg-background">{t("tools.inbox.reload")}</button>
          <button onClick={allRead} disabled={!unread} className="rounded-md border border-border px-2.5 py-1 hover:bg-background disabled:opacity-50">{t("tools.inbox.markAllRead")}</button>
        </div>
      </div>
      {shown.length ? (
        <ul className="divide-y divide-border">
          {shown.map((h) => (
            <li key={h.id} className={`flex items-start gap-3 py-2 ${h.read ? "" : "-mx-2 rounded-md bg-accent/[0.07] px-2"}`}>
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${h.read ? "bg-transparent" : "bg-accent"}`} />
              <div className="min-w-0 flex-1">
                <div className={`text-sm ${h.read ? "" : "font-medium"}`}>{title(h)}</div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                  <span className="tabular">{fmt.date(h.ts ?? h.created_at)}</span>
                  {h.type && <span>{typeLabel(h.type, t)}</span>}
                  {h.rule_name ? <span>{t("tools.inbox.rule", { name: h.rule_name })}</span> : h.rule_id ? <span>{t("tools.inbox.ruleDeleted", { id: h.rule_id })}</span> : null}
                  {h.car_id && <Link className="text-accent hover:underline" href={carHref(h.car_id, h.brand, h.model)} onClick={() => !h.read && setRead(h, true)}>{t("tools.inbox.offer")}</Link>}
                  {h.brand && h.model && <Link className="text-accent hover:underline" href={modelHref(h.brand, h.model)} onClick={() => !h.read && setRead(h, true)}>{h.brand} {h.model}</Link>}
                  {h.brand && <Link className="text-accent hover:underline" href={brandHref(h.brand)} onClick={() => !h.read && setRead(h, true)}>{h.brand}</Link>}
                </div>
              </div>
              <button onClick={() => setRead(h, !h.read)} className="shrink-0 text-xs text-muted hover:text-foreground">{h.read ? t("tools.inbox.markUnread") : t("tools.inbox.markRead")}</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted">{onlyUnread ? t("tools.inbox.emptyUnread") : t("tools.inbox.empty")}</p>
      )}
    </section>
  );
}
