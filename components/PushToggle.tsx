"use client";
// Enable/disable Web Push alerts for this browser (service worker /sw.js + /api/push).
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/client";

type State = "loading" | "unsupported" | "denied" | "off" | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export default function PushToggle({ initialCount }: { initialCount: number }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<State>("loading");
  const [count, setCount] = useState(initialCount);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext) return setState("unsupported");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
      // keep the stored locale in sync with the UI language
      if (sub) await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "subscribe", subscription: sub.toJSON(), locale }) });
    })().catch((e) => { setMsg(t("push.error", { msg: (e as Error).message })); setState("unsupported"); });
  }, [locale, t]);

  const post = async (body: unknown) => {
    const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    if (typeof j.subscriptions === "number") setCount(j.subscriptions);
    return j;
  };

  const enable = async () => {
    setBusy(true); setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "denied" : "off"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const { publicKey } = await (await fetch("/api/push")).json();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
      await post({ action: "subscribe", subscription: sub.toJSON(), locale });
      setState("on");
    } catch (e) {
      setMsg(t("push.error", { msg: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const disable = async () => {
    setBusy(true); setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) { await post({ action: "unsubscribe", endpoint: sub.endpoint }); await sub.unsubscribe(); }
      setState("off");
    } catch (e) {
      setMsg(t("push.error", { msg: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const test = async () => {
    setBusy(true); setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return;
      const j = await post({ action: "test", endpoint: sub.endpoint, locale });
      setMsg(j.ok ? t("push.testSent") : t("push.testFailed"));
    } catch (e) {
      setMsg(t("push.error", { msg: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const btn = "rounded-md border border-border px-3 py-1.5 text-sm hover:bg-background disabled:opacity-50";
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-sm font-semibold">{t("push.title")}</h2>
          <p className="text-xs text-muted">{t("push.subtitle")}</p>
          <p className="mt-2 text-sm">
            {state === "on" && <span className="text-down">● {t("push.on")}</span>}
            {state === "off" && <span className="text-muted">○ {t("push.off")}</span>}
            {state === "denied" && <span className="text-up">{t("push.denied")}</span>}
            {state === "unsupported" && <span className="text-muted">{t("push.unsupported")}</span>}
            <span className="ml-2 text-xs text-muted">· {t("push.devices", { n: count })}</span>
          </p>
          {msg && <p className="mt-1 text-xs text-muted">{msg}</p>}
        </div>
        <div className="flex gap-2">
          {state === "off" && <button className={`${btn} bg-accent text-card hover:bg-accent`} disabled={busy} onClick={enable}>{t("push.enable")}</button>}
          {state === "on" && <><button className={btn} disabled={busy} onClick={test}>{t("push.test")}</button><button className={btn} disabled={busy} onClick={disable}>{t("push.disable")}</button></>}
        </div>
      </div>
    </section>
  );
}
