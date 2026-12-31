// i18n helpers for the tools area (usable on server and client).
import * as Events from "@/lib/events";
import type { EventDescription, EventRow } from "@/lib/events";
import type { TFunction, Vars } from "@/lib/i18n/config";

// lib/events gains `describeEvent(e, t?)` / `eventTypeLabel(type, t)` (translated); stay compatible
// with the older German-only signature.
const ev = Events as unknown as {
  describeEvent: (e: EventRow, t?: TFunction) => EventDescription;
  eventTypeLabel?: (type: string, t: TFunction) => string;
};

/** `t(key)` with a fallback when the key does not exist. */
export function tOr(t: TFunction, key: string, fallback: string, vars?: Vars) {
  const s = t(key, vars);
  return s === key ? fallback : s;
}

export function typeLabel(type: string, t: TFunction): string {
  if (typeof ev.eventTypeLabel === "function") {
    const s = ev.eventTypeLabel(type, t);
    // ignore untranslated results (the raw type or an unresolved message key like "x.y.type")
    if (s && s !== type && !/^\w+(\.\w+)+$/.test(s)) return s;
  }
  return tOr(t, `tools.eventType.${type}`, type);
}

export function describe(e: EventRow, t: TFunction): EventDescription {
  return ev.describeEvent(e, t);
}

/** Error payload of the tools API: `{error, code?, vars?}` – translated when a code is present. */
export type ApiError = { error: string; code?: string; vars?: Vars };
export function apiError(j: ApiError, t: TFunction): string {
  return j.code ? tOr(t, `tools.err.${j.code}`, j.error, j.vars) : j.error;
}
