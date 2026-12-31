// Server-only: alert rule CRUD + preview. Hits are written by the importer (Agent A);
// the UI only manages rules and the read flag.
import { all, get, run } from "@/lib/db";
import { plain, plainOne } from "./plain";
import { EVENT_TYPES } from "@/lib/events";
import { ruleMatches } from "@/lib/ingest/alerts";

export type AlertRule = {
  id: number;
  name: string;
  enabled: number;
  event_types: string;
  brand: string | null;
  model: string | null;
  car_id: string | null;
  fuel: string | null;
  direction: "down" | "up" | null;
  min_pct: number | null;
  max_price: number | null;
  notify_macos: number;
  created_at: string;
};
export type RuleInput = Omit<AlertRule, "id" | "created_at">;

export type AlertHit = {
  id: number; rule_id: number | null; event_id: number | null; ts: string | null; type: string | null;
  car_id: string | null; brand: string | null; model: string | null; message: string | null;
  read: number; created_at: string; rule_name: string | null;
  /** The referenced event if it still exists (events are recomputed; matched by id + type/car/ts). */
  event: PreviewEvent | null;
};

const VALID_TYPES = new Set(EVENT_TYPES.map((t) => t.type));
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const numOrNull = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bool01 = (v: unknown, dflt: number) => (v == null ? dflt : v === true || v === 1 || v === "1" || v === "true" ? 1 : 0);

/** Validate/normalize a rule from a JSON body. */
export function parseRuleInput(b: Record<string, unknown>): { ok: true; rule: RuleInput } | { ok: false; error: string; code: string; vars?: Record<string, string> } {
  const name = str(b.name);
  if (!name) return { ok: false, error: "Name is required.", code: "nameRequired" };
  const rawTypes = Array.isArray(b.event_types) ? b.event_types : String(b.event_types ?? "").split(",");
  const types = [...new Set(rawTypes.map((t) => String(t).trim()).filter(Boolean))];
  if (!types.length) return { ok: false, error: "Select at least one event type.", code: "typesRequired" };
  const bad = types.filter((t) => !VALID_TYPES.has(t));
  if (bad.length) return { ok: false, error: `Unknown event type(s): ${bad.join(", ")}`, code: "unknownTypes", vars: { types: bad.join(", ") } };
  const dir = str(b.direction);
  if (dir && dir !== "down" && dir !== "up" && dir !== "any") return { ok: false, error: "direction must be down, up or any.", code: "direction" };
  const min_pct = numOrNull(b.min_pct);
  const max_price = numOrNull(b.max_price);
  if (min_pct != null && min_pct < 0) return { ok: false, error: "min % must be ≥ 0.", code: "minPct" };
  return {
    ok: true,
    rule: {
      name,
      enabled: bool01(b.enabled, 1),
      event_types: types.join(","),
      brand: str(b.brand),
      model: str(b.model),
      car_id: str(b.car_id),
      fuel: str(b.fuel),
      direction: dir === "down" || dir === "up" ? dir : null,
      min_pct,
      max_price,
      notify_macos: bool01(b.notify_macos, 1),
    },
  };
}

export function listRules(): AlertRule[] {
  return plain(all<AlertRule>("SELECT * FROM alert_rules ORDER BY enabled DESC, name COLLATE NOCASE"));
}
export function getRule(id: number) {
  return plainOne(get<AlertRule>("SELECT * FROM alert_rules WHERE id = ?", id));
}
const nowTs = () => new Date().toISOString().slice(0, 19).replace("T", " ");

export function createRule(r: RuleInput): AlertRule {
  const res = run(
    `INSERT INTO alert_rules(name, enabled, event_types, brand, model, car_id, fuel, direction, min_pct, max_price, notify_macos, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    r.name, r.enabled, r.event_types, r.brand, r.model, r.car_id, r.fuel, r.direction, r.min_pct, r.max_price, r.notify_macos, nowTs(),
  );
  return getRule(Number(res.lastInsertRowid))!;
}
export function updateRule(id: number, r: RuleInput) {
  run(
    `UPDATE alert_rules SET name=?, enabled=?, event_types=?, brand=?, model=?, car_id=?, fuel=?, direction=?, min_pct=?, max_price=?, notify_macos=? WHERE id=?`,
    r.name, r.enabled, r.event_types, r.brand, r.model, r.car_id, r.fuel, r.direction, r.min_pct, r.max_price, r.notify_macos, id,
  );
  return getRule(id);
}
export function setRuleEnabled(id: number, enabled: boolean) {
  run("UPDATE alert_rules SET enabled = ? WHERE id = ?", enabled ? 1 : 0, id);
  return getRule(id);
}
export function deleteRule(id: number) {
  return Number(run("DELETE FROM alert_rules WHERE id = ?", id).changes);
}

export type PreviewEvent = { id: number; ts: string; type: string; car_id: string | null; brand: string | null; model: string | null; field: string | null; old_value: string | null; new_value: string | null; pct: number | null; details: string | null };
type PreviewRow = PreviewEvent & { snapshot_id: number | null; fuel: string | null; trim: string | null; cur_min: number | null };

/**
 * How many events of the last `days` days (anchored at the newest event) would have matched.
 * Uses the importer's own `ruleMatches` (lib/ingest/alerts.ts) so preview and real evaluation
 * share identical semantics; SQL only pre-filters by event type and date. The event columns
 * (fuel, trim, cur_min = offer's min_b2c in that snapshot) mirror the importer's query.
 */
export function previewRule(r: RuleInput, days = 30) {
  const types = r.event_types.split(",").map((t) => t.trim()).filter(Boolean);
  const anchor = get<{ d: string | null }>("SELECT MAX(day) AS d FROM events")?.d ?? null;
  if (!anchor || !types.length) return { count: 0, since: null, until: anchor, byType: [], sample: [] as PreviewEvent[] };
  const since = get<{ d: string }>("SELECT date(?, ?) AS d", anchor, `-${days} days`)!.d;
  const rows = all<PreviewRow>(
    `SELECT e.id, e.ts, e.snapshot_id, e.type, e.car_id, e.brand, e.model, e.field, e.old_value, e.new_value,
            e.pct, e.details, c.fuel, coalesce(c.equipment_line, c.trim_name) AS trim,
            (SELECT o.min_b2c FROM obs o WHERE o.snapshot_id = e.snapshot_id AND o.car_id = e.car_id) AS cur_min
     FROM events e LEFT JOIN cars c ON c.car_id = e.car_id
     WHERE e.day >= ? AND e.type IN (${types.map(() => "?").join(",")})
     ORDER BY e.ts DESC, e.id DESC`,
    since, ...types,
  );
  const rule = { id: 0, ...r };
  const matched = rows.filter((e) => ruleMatches(rule, e));
  const byTypeMap = new Map<string, number>();
  for (const e of matched) byTypeMap.set(e.type, (byTypeMap.get(e.type) ?? 0) + 1);
  const byType = [...byTypeMap.entries()].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n);
  const sample: PreviewEvent[] = matched.slice(0, 10).map((e) => ({
    id: e.id, ts: e.ts, type: e.type, car_id: e.car_id, brand: e.brand, model: e.model, field: e.field,
    old_value: e.old_value, new_value: e.new_value, pct: e.pct, details: e.details,
  }));
  return { count: matched.length, since, until: anchor, byType, sample };
}

type HitRow = Omit<AlertHit, "event"> & {
  ev_id: number | null; ev_ts: string | null; ev_field: string | null; ev_old: string | null;
  ev_new: string | null; ev_pct: number | null; ev_details: string | null;
};
export function listHits(opts: { unreadOnly?: boolean; limit?: number } = {}): AlertHit[] {
  // The stored message is German; the UI re-describes the event in the user's language when the
  // event row still exists. Event ids can change when the timeline is recomputed, so also require
  // the same type / offer / timestamp.
  const rows = all<HitRow>(
    `SELECT h.*, r.name AS rule_name,
            e.id AS ev_id, e.ts AS ev_ts, e.field AS ev_field, e.old_value AS ev_old, e.new_value AS ev_new,
            e.pct AS ev_pct, e.details AS ev_details
     FROM alert_hits h
     LEFT JOIN alert_rules r ON r.id = h.rule_id
     LEFT JOIN events e ON e.id = h.event_id AND e.type = h.type AND e.ts = h.ts AND e.car_id IS h.car_id
     ${opts.unreadOnly ? "WHERE h.read = 0" : ""} ORDER BY h.ts DESC, h.id DESC LIMIT ?`,
    opts.limit ?? 200,
  );
  return rows.map(({ ev_id, ev_ts, ev_field, ev_old, ev_new, ev_pct, ev_details, ...h }) => ({
    ...h,
    event: ev_id == null ? null : {
      id: ev_id, ts: ev_ts ?? h.ts ?? "", type: h.type ?? "", car_id: h.car_id, brand: h.brand, model: h.model,
      field: ev_field, old_value: ev_old, new_value: ev_new, pct: ev_pct, details: ev_details,
    },
  }));
}
export function unreadCount(): number {
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM alert_hits WHERE read = 0")?.n ?? 0;
}
export function markRead(ids: number[] | "all", read = true) {
  if (ids === "all") return Number(run("UPDATE alert_hits SET read = ? WHERE read <> ?", read ? 1 : 0, read ? 1 : 0).changes);
  if (!ids.length) return 0;
  return Number(run(`UPDATE alert_hits SET read = ? WHERE id IN (${ids.map(() => "?").join(",")})`, read ? 1 : 0, ...ids).changes);
}

/** Options for the rule form selects. */
export function ruleFormOptions() {
  const cars = plain(all<{ car_id: string; brand: string | null; model: string | null; trim_name: string | null; color: string | null; fuel: string | null }>(
    "SELECT car_id, brand, model, trim_name, color, fuel FROM cars ORDER BY brand, model, car_id",
  ));
  const brands = [...new Set(cars.map((c) => c.brand).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b));
  const fuels = [...new Set(cars.map((c) => c.fuel).filter((b): b is string => !!b))].sort();
  return { cars, brands, fuels };
}
