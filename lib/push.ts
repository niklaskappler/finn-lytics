// Web Push (browser notifications) for alerts. Used by the importer (send) and the Next API (subscribe).
// Strip-types compatible: relative `.ts` imports only.
//
// VAPID keys: taken from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY if set, otherwise generated once and
// stored in meta 'vapid_keys' (so all processes sharing the DB use the same keys).
// Browsers require HTTPS for push, except on http://localhost.
import * as webpush from "web-push";
import type { DatabaseSync } from "node:sqlite";
import { getMeta, setMeta } from "./db.ts";

export type PushPayload = { title: string; body: string; url?: string; tag?: string };
export type StoredSubscription = { endpoint: string; keys_json: string; locale: string };

export function vapidKeys(conn: DatabaseSync): { publicKey: string; privateKey: string } {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  const stored = getMeta("vapid_keys", conn);
  if (stored) return JSON.parse(stored);
  const keys = webpush.generateVAPIDKeys();
  setMeta("vapid_keys", JSON.stringify(keys), conn);
  return keys;
}

function configure(conn: DatabaseSync) {
  const { publicKey, privateKey } = vapidKeys(conn);
  // The subject is a contact URL/mailto for the push service; a neutral default is fine.
  webpush.setVapidDetails(process.env.VAPID_SUBJECT ?? "https://github.com/finn-lytics", publicKey, privateKey);
}

export function saveSubscription(
  conn: DatabaseSync,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  locale: string,
  userAgent: string | null,
) {
  conn
    .prepare(
      `INSERT INTO push_subscriptions(endpoint, keys_json, locale, user_agent, created_at)
       VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET keys_json = excluded.keys_json, locale = excluded.locale,
         user_agent = excluded.user_agent, failures = 0`,
    )
    .run(sub.endpoint, JSON.stringify(sub.keys), locale, userAgent, new Date().toISOString());
}

export function deleteSubscription(conn: DatabaseSync, endpoint: string) {
  conn.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
}

export function subscriptionCount(conn: DatabaseSync): number {
  return (conn.prepare("SELECT count(*) n FROM push_subscriptions").get() as { n: number }).n;
}

/**
 * Send a payload to every subscription; `payloadFor` may tailor it to the subscription's locale.
 * Expired subscriptions (404/410) are removed. Returns counts.
 */
export async function sendPushToAll(
  conn: DatabaseSync,
  payloadFor: (locale: string) => PushPayload,
  only?: string,
): Promise<{ sent: number; failed: number; removed: number }> {
  const subs = (only
    ? conn.prepare("SELECT endpoint, keys_json, locale FROM push_subscriptions WHERE endpoint = ?").all(only)
    : conn.prepare("SELECT endpoint, keys_json, locale FROM push_subscriptions").all()) as StoredSubscription[];
  if (!subs.length) return { sent: 0, failed: 0, removed: 0 };
  configure(conn);
  let sent = 0, failed = 0, removed = 0;
  const now = new Date().toISOString();
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: JSON.parse(s.keys_json) },
          JSON.stringify(payloadFor(s.locale)),
          { TTL: 24 * 3600 },
        );
        conn.prepare("UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE endpoint = ?").run(now, s.endpoint);
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          deleteSubscription(conn, s.endpoint);
          removed++;
        } else {
          conn.prepare("UPDATE push_subscriptions SET failures = failures + 1 WHERE endpoint = ?").run(s.endpoint);
          failed++;
        }
      }
    }),
  );
  return { sent, failed, removed };
}
