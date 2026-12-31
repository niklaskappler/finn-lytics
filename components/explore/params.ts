// Server-safe helpers for URL search params.
export type SP = Record<string, string | string[] | undefined>;

export const one = (sp: SP, k: string): string | undefined => {
  const v = sp[k];
  const s = Array.isArray(v) ? v[0] : v;
  return s === "" ? undefined : s;
};
export const many = (sp: SP, k: string): string[] => {
  const v = sp[k];
  const arr = v == null ? [] : Array.isArray(v) ? v : [v];
  return arr.flatMap((s) => s.split(",")).filter(Boolean);
};

/** Build `path?query` from current params with a patch (null/"" removes the key). */
export function hrefWith(path: string, sp: SP, patch: Record<string, string | number | null | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k in patch || v == null) continue;
    for (const s of Array.isArray(v) ? v : [v]) u.append(k, s);
  }
  for (const [k, v] of Object.entries(patch)) if (v != null && v !== "") u.set(k, String(v));
  const q = u.toString();
  return q ? `${path}?${q}` : path;
}

/** Period selector (labels: t(`explore.range.${key}`)). */
export const RANGES = [
  { key: "7", days: 7 },
  { key: "30", days: 30 },
  { key: "90", days: 90 },
  { key: "365", days: 365 },
  { key: "all", days: 100000 },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];
export const rangeOf = (key: string | undefined, fallback: RangeKey = "90") =>
  RANGES.find((r) => r.key === key) ?? RANGES.find((r) => r.key === fallback)!;

/** Price basis selector (labels: t(`explore.term.${key}`)). */
export const TERM_KEYS = ["min", "6", "12", "18", "24"] as const;
