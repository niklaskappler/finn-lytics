// Web Push subscription management.
// GET → { publicKey, subscriptions }   POST { action: "subscribe" | "unsubscribe" | "test", ... }
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deleteSubscription, saveSubscription, sendPushToAll, subscriptionCount, vapidKeys } from "@/lib/push";
import { isLocale } from "@/lib/i18n/config";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ publicKey: vapidKeys(db()).publicKey, subscriptions: subscriptionCount(db()) });
}

type Body = {
  action?: string;
  locale?: string;
  endpoint?: string;
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
};

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const locale = isLocale(body.locale) ? body.locale : "de";
  if (body.action === "subscribe") {
    const s = body.subscription;
    if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth)
      return NextResponse.json({ error: "invalid subscription" }, { status: 400 });
    saveSubscription(db(), { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, locale, req.headers.get("user-agent"));
    return NextResponse.json({ ok: true, subscriptions: subscriptionCount(db()) });
  }
  if (body.action === "unsubscribe") {
    if (!body.endpoint) return NextResponse.json({ error: "endpoint missing" }, { status: 400 });
    deleteSubscription(db(), body.endpoint);
    return NextResponse.json({ ok: true, subscriptions: subscriptionCount(db()) });
  }
  if (body.action === "test") {
    if (!body.endpoint) return NextResponse.json({ error: "endpoint missing" }, { status: 400 });
    const r = await sendPushToAll(
      db(),
      (l) =>
        l === "de"
          ? { title: "finn-lytics", body: "Test: Browser-Benachrichtigungen funktionieren ✓", url: "/alerts", tag: "finn-test" }
          : { title: "finn-lytics", body: "Test: browser notifications are working ✓", url: "/alerts", tag: "finn-test" },
      body.endpoint,
    );
    return NextResponse.json({ ok: r.sent > 0, ...r });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
