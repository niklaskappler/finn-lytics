// Alert evaluation: match new events against enabled alert_rules, insert alert_hits and notify:
// Web Push to all subscribed browsers (sendPendingPush), plus macOS Notification Center only when
// FINN_MACOS_NOTIFY=1 on a Mac. Strip-types compatible.
import { execFileSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { getMeta, setMeta } from "../db.ts";
import { sendPushToAll, type PushPayload } from "../push.ts";
import { describeEvent } from "../events.ts";
import { translate } from "../i18n/config.ts";
import { MESSAGES } from "../i18n/messages/index.ts";

type PendingNotice = { rule: string; msg: string; ev: EvRow };
let pendingPush: PendingNotice[] = [];

const tEn = (key: string, vars?: Record<string, string | number | null | undefined>) => translate(MESSAGES.en, MESSAGES.de, key, vars);
const ALERTS_TITLE: Record<string, string> = { de: "finn-lytics Alert", en: "finn-lytics alert" };

function noticeUrl(e: EvRow): string {
  if (e.car_id && !/(removed)$/.test(e.type)) return `/cars/${encodeURIComponent(e.car_id)}`;
  if (e.brand && e.model) return `/brands/${encodeURIComponent(e.brand)}/${encodeURIComponent(e.model)}`;
  if (e.brand) return `/brands/${encodeURIComponent(e.brand)}`;
  return "/alerts";
}

function noticeText(n: PendingNotice, locale: string): string {
  if (locale === "de") return n.msg;
  try {
    const d = describeEvent(n.ev as never, tEn);
    return d.detail ? `${d.title} – ${d.detail}` : d.title;
  } catch {
    return n.msg;
  }
}

/** Build the push payload for a batch of notices in one locale (> 3 notices → one summary). */
function pushPayload(batch: PendingNotice[], locale: string): PushPayload {
  const title = ALERTS_TITLE[locale] ?? ALERTS_TITLE.en;
  if (batch.length === 1) return { title, body: noticeText(batch[0], locale), url: noticeUrl(batch[0].ev), tag: `finn-${batch[0].ev.id}` };
  const lines = batch.slice(0, 3).map((n) => "• " + noticeText(n, locale));
  const more = batch.length > 3 ? (locale === "de" ? `\n… und ${batch.length - 3} weitere` : `\n… and ${batch.length - 3} more`) : "";
  const head = locale === "de" ? `${batch.length} neue Alerts` : `${batch.length} new alerts`;
  return { title: `${title}: ${head}`, body: lines.join("\n") + more, url: "/alerts", tag: "finn-batch" };
}

/** Send collected alert notifications as Web Push. Call (await) after runAlerts, before closing the DB. */
export async function sendPendingPush(db: DatabaseSync, opts: { quiet?: boolean } = {}): Promise<number> {
  const batch = pendingPush;
  pendingPush = [];
  if (!batch.length) return 0;
  try {
    const r = await sendPushToAll(db, (locale) => pushPayload(batch, locale));
    if (!opts.quiet) console.log(`  push: ${r.sent} sent, ${r.failed} failed, ${r.removed} expired subscriptions removed`);
    return r.sent;
  } catch (e) {
    console.error(`  push failed: ${(e as Error).message}`);
    return 0;
  }
}

type Rule = {
  id: number; name: string; event_types: string; brand: string | null; model: string | null;
  car_id: string | null; fuel: string | null; direction: string | null; min_pct: number | null;
  max_price: number | null; notify_macos: number;
};
type EvRow = {
  id: number; ts: string; snapshot_id: number | null; type: string; car_id: string | null;
  brand: string | null; model: string | null; field: string | null; old_value: string | null;
  new_value: string | null; pct: number | null; details: string | null;
  fuel: string | null; trim: string | null; cur_min: number | null;
};

const DEFAULT_RULES = [
  { name: "Neue Marke", event_types: "brand_added", direction: null, min_pct: null, notify_macos: 1 },
  { name: "Neues Modell", event_types: "model_added", direction: null, min_pct: null, notify_macos: 1 },
  { name: "Preissenkung ≥ 5 %", event_types: "price_change", direction: "down", min_pct: 5, notify_macos: 1 },
];

const eur = (v: string | number | null) => {
  if (v === null || v === undefined || v === "") return "–";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return (
    n.toLocaleString("de-DE", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }) + " €"
  );
};
const pctStr = (p: number | null) => {
  if (p === null || p === undefined) return "";
  const s = Math.abs(p).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return ` (${p < 0 ? "−" : "+"}${s} %)`;
};
const FIELD_LABEL: Record<string, string> = { min_b2c: "", msrp: "" };
function fieldLabel(f: string | null): string {
  if (!f || f in FIELD_LABEL) return "";
  const m = /^b2([bc])_(\d+)$/.exec(f);
  if (!m) return ` [${f}]`;
  return ` [${m[2]} Mon. ${m[1] === "c" ? "privat" : "gewerblich"}]`;
}

export function eventMessage(e: EvRow): string {
  const name = [e.brand, e.model, e.trim].filter(Boolean).join(" ") || e.car_id || "";
  const bm = [e.brand, e.model].filter(Boolean).join(" ");
  const d = e.details ? (JSON.parse(e.details) as Record<string, any>) : {};
  switch (e.type) {
    case "price_change": {
      const down = (e.pct ?? 0) < 0;
      return `${down ? "Preis gesenkt" : "Preis erhöht"}: ${name}${fieldLabel(e.field)} – ${eur(e.old_value)} → ${eur(e.new_value)}${pctStr(e.pct)}`;
    }
    case "msrp_change":
      return `UPE geändert: ${name} – ${eur(e.old_value)} → ${eur(e.new_value)}${pctStr(e.pct)}`;
    case "car_added":
      return `${d.relisted ? "Wieder im Angebot" : "Neues Angebot"}: ${name}${e.cur_min ? ` – ab ${eur(e.cur_min)}/Monat` : ""}`;
    case "car_removed":
      return `Angebot entfernt: ${name}`;
    case "brand_added":
      return `${d.new_ever === false ? "Marke wieder da" : "Neue Marke"}: ${e.brand}`;
    case "brand_removed":
      return `Marke nicht mehr im Angebot: ${e.brand}`;
    case "model_added":
      return `${d.new_ever === false ? "Modell wieder da" : "Neues Modell"}: ${bm}`;
    case "model_removed":
      return `Modell nicht mehr im Angebot: ${bm}`;
    case "config_added":
      return `${d.new_ever === false ? "Konfiguration wieder da" : "Neue Konfiguration"}: ${bm}${d.label ? ` · ${d.label}` : ""}`;
    case "config_removed":
      return `Konfiguration nicht mehr im Angebot: ${bm}${d.label ? ` · ${d.label}` : ""}`;
    case "label_change":
      return `Label geändert: ${name} – „${e.old_value ?? "–"}“ → „${e.new_value ?? "–"}“`;
    case "terms_change":
      return `Laufzeiten geändert: ${name} – ${e.old_value ?? "–"} → ${e.new_value ?? "–"} Monate`;
    case "sold_out":
      return `Ausverkauft: ${name}`;
    case "back_in_stock":
      return `Wieder verfügbar: ${name} (${e.new_value} Stück)`;
    case "promo_started":
      return `Aktion gestartet: ${e.field}${d.n_cars ? ` (${d.n_cars} Autos)` : ""}`;
    case "promo_ended":
      return `Aktion beendet: ${e.field}`;
  }
  return `${e.type}: ${name}`;
}

const eq = (a: string | null, b: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export function ruleMatches(r: Rule, e: EvRow): boolean {
  const types = r.event_types.split(",").map((t) => t.trim()).filter(Boolean);
  if (!types.includes(e.type)) return false;
  // brand_added / model_added alert only for genuinely new ones (not re-appearances after an absence)
  if ((e.type === "brand_added" || e.type === "model_added") && e.details && /"new_ever":false/.test(e.details)) return false;
  if (r.brand && !eq(r.brand, e.brand)) return false;
  if (r.model && !eq(r.model, e.model)) return false;
  if (r.car_id && r.car_id !== e.car_id) return false;
  if (r.fuel && !eq(r.fuel, e.fuel)) return false;
  const numeric = e.type === "price_change" || e.type === "msrp_change";
  if (numeric) {
    if (r.direction === "down" && !((e.pct ?? 0) < 0)) return false;
    if (r.direction === "up" && !((e.pct ?? 0) > 0)) return false;
    if (r.min_pct !== null && r.min_pct !== undefined && !(Math.abs(e.pct ?? 0) >= r.min_pct)) return false;
  }
  if (r.max_price !== null && r.max_price !== undefined) {
    let price: number | null = e.cur_min;
    if (e.type === "price_change" && e.field === "min_b2c" && e.new_value !== null) price = Number(e.new_value);
    if (price === null || !(price <= r.max_price)) return false;
  }
  return true;
}

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function notifyMacos(title: string, message: string, subtitle?: string) {
  if (process.platform !== "darwin") return;
  const script =
    `display notification "${esc(message)}" with title "${esc(title)}"` + (subtitle ? ` subtitle "${esc(subtitle)}"` : "");
  try {
    execFileSync("osascript", ["-e", script], { timeout: 5000, stdio: "ignore" });
  } catch {
    /* notifications are best effort */
  }
}

export function seedDefaultRules(db: DatabaseSync) {
  if (getMeta("alerts_seeded", db)) return;
  const n = (db.prepare("SELECT count(*) n FROM alert_rules").get() as { n: number }).n;
  if (n === 0) {
    const ins = db.prepare(
      `INSERT INTO alert_rules(name, enabled, event_types, direction, min_pct, notify_macos, created_at)
       VALUES(?, 1, ?, ?, ?, ?, ?)`,
    );
    const now = new Date().toISOString();
    for (const r of DEFAULT_RULES) ins.run(r.name, r.event_types, r.direction, r.min_pct, r.notify_macos, now);
  }
  setMeta("alerts_seeded", new Date().toISOString(), db);
}

export function runAlerts(db: DatabaseSync, opts: { quiet?: boolean; notify?: boolean } = {}): { hits_new: number } {
  seedDefaultRules(db);
  const newest = (db
    .prepare(`SELECT max(m) m FROM (SELECT max(ts, coalesce(json_extract(details, '$.confirmed_ts'), '')) m FROM events)`)
    .get() as { m: string | null }).m;
  const wm = getMeta("alerts_through_ts", db);
  if (wm === null || wm === "") {
    // first run: never fire historic alerts
    setMeta("alerts_through_ts", newest ?? "0000", db);
    return { hits_new: 0 };
  }
  const rules = db.prepare("SELECT * FROM alert_rules WHERE enabled = 1").all() as Rule[];
  const evs = db
    .prepare(
      `SELECT e.id, e.ts, e.snapshot_id, e.type, e.car_id, e.brand, e.model, e.field, e.old_value, e.new_value,
              e.pct, e.details, c.fuel, coalesce(c.equipment_line, c.trim_name) AS trim,
              (SELECT o.min_b2c FROM obs o WHERE o.snapshot_id = e.snapshot_id AND o.car_id = e.car_id) AS cur_min
       FROM events e LEFT JOIN cars c ON c.car_id = e.car_id
       WHERE e.ts > ?1 OR (e.details IS NOT NULL AND json_extract(e.details, '$.confirmed_ts') > ?1)
       ORDER BY e.ts, e.id`,
    )
    .all(wm) as EvRow[];
  if (!evs.length) return { hits_new: 0 };

  const exists = db.prepare(
    "SELECT 1 FROM alert_hits WHERE rule_id = ? AND ts = ? AND type = ? AND coalesce(car_id,'') = ? AND message = ? LIMIT 1",
  );
  const ins = db.prepare(
    `INSERT INTO alert_hits(rule_id, event_id, ts, type, car_id, brand, model, message, read, created_at)
     VALUES(?,?,?,?,?,?,?,?,0,?)`,
  );
  const notify: PendingNotice[] = [];
  let hits = 0;
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const e of evs) {
      let msg: string | null = null;
      for (const r of rules) {
        if (!ruleMatches(r, e)) continue;
        msg ??= eventMessage(e);
        if (exists.get(r.id, e.ts, e.type, e.car_id ?? "", msg)) continue;
        ins.run(r.id, e.id, e.ts, e.type, e.car_id, e.brand, e.model, msg, now);
        hits++;
        if (r.notify_macos) notify.push({ rule: r.name, msg, ev: e });
      }
    }
    setMeta("alerts_through_ts", newest && newest > wm ? newest : wm, db);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  if (opts.notify !== false && notify.length) pendingPush.push(...notify);
  if (opts.notify !== false && notify.length && process.platform === "darwin" && process.env.FINN_MACOS_NOTIFY === "1") {
    if (notify.length > 3) {
      const rulesHit = [...new Set(notify.map((n) => n.rule))].join(", ");
      notifyMacos("finn-lytics", `${notify.length} neue Alerts – ${notify[0].msg} …`, rulesHit);
    } else {
      for (const n of notify) notifyMacos("finn-lytics", n.msg, n.rule);
    }
  }
  if (!opts.quiet && hits) console.log(`  alerts: ${hits} hits (${notify.length} notified)`);
  return { hits_new: hits };
}
