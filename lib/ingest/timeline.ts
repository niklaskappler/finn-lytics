// Timeline pass: derive `events` and `daily` from `obs`, walking snapshots in ts order.
// Incremental via a checkpoint (state at the end of the last fully processed day) stored in
// table ingest_timeline_state; meta 'timeline_checkpoint' holds a small JSON summary.
// Strip-types compatible.
import type { DatabaseSync } from "node:sqlite";
import { getMeta, setMeta } from "../db.ts";

export type TimelineResult = {
  mode: "full" | "incremental" | "none";
  events_new: number;
  daily_rows: number;
  from_day: string | null;
  suppressed: Record<string, number>;
};

// ---------------------------------------------------------------- tuning
/** A value that flips A→B→A within this many hours produces no events at all. */
const REVERT_WINDOW_H = 3;
/** Offer must be missing in this many consecutive complete snapshots to count as removed. */
const REMOVE_DEBOUNCE = 2;
/** A complete snapshot with fewer cars than this share of the recent median is ignored for presence. */
const GLITCH_RATIO = 0.85;
/**
 * Interpolate missing whole days only for gaps of at most this many days.
 * 0 (default) = never interpolate: missing days stay missing and are shown as "no data" gaps.
 * Override with FINN_INTERPOLATE_DAYS (then run `npm run ingest:full`).
 */
const MAX_INTERP_GAP = Number(process.env.FINN_INTERPOLATE_DAYS ?? 0);
/** At most this many consecutive "glitch" snapshots are ignored; after that the drop is accepted. */
const MAX_GLITCH_RUN = 3;
/** Presence flapping windows (hours): removed→added or added→removed within this span cancel out. */
/** max hours between two observations of an offer for a stock change to count as units out/in */
const UNITS_MAX_GAP_H = 26;
const PRESENCE_WINDOW_H = { car: 6, model: 24, brand: 24, promo: 24 };

const TERM_COLS = ["b2c_6", "b2c_12", "b2c_18", "b2c_24", "b2b_6", "b2b_12", "b2b_18", "b2b_24"] as const;
const DAILY_COLS = [
  "day", "car_id", "brand", "model", "fuel", "n_obs", "availability", "avail_min", "avail_max",
  "units_out", "units_in", "min_b2c", "min_b2b", ...TERM_COLS, "msrp", "lead_days", "label", "dp_min_b2c", "dp_derived", "interpolated", "as_card",
] as const;

// ---------------------------------------------------------------- state
type LastObs = {
  ts: string;
  av: number | null;
  min: number | null;
  msrp: number | null;
  label: string | null;
  terms: string | null;
  pk: string; // prices_json + '|' + terms (change detection key)
  lp?: number | null; // colour-picker price (color_list.pricing)
  v?: boolean; // last seen only as a colour variant
};
/** values carried into daily rows (index-aligned with DAILY_VALS) */
const DAILY_VALS = ["min_b2c", "min_b2b", ...TERM_COLS, "msrp", "lead_days", "label", "dp_min_b2c", "dp_derived"] as const;
type DailyLast = { day: string; av: number | null; vals: (number | string | null)[] };
type Missing = { n: number; ts: string; sid: number };

type State = {
  last: Record<string, LastObs>;
  dly: Record<string, DailyLast>;
  confirmed: string[];
  missing: Record<string, Missing>;
  everConfirmed: string[];
  brandsEver: string[];
  modelsEver: string[];
  /** configuration ids (FINN cards) ever listed */
  configsEver?: string[];
  promos: Record<string, { n: number; miss: number; missTs: string | null; missSid: number | null }>;
  everPromos: string[];
  baseline: boolean;
  recentN: number[];
  glitchRun: number;
  glitchFirst: { ts: string; sid: number } | null;
  lastCompleteTs: string | null;
  /** has_variants of the last accepted complete snapshot */
  lastHadVariants?: boolean;
};

function emptyState(): State {
  return {
    last: {}, dly: {}, confirmed: [], missing: {}, everConfirmed: [], brandsEver: [], modelsEver: [],
    promos: {}, everPromos: [], baseline: false, recentN: [], glitchRun: 0, glitchFirst: null, lastCompleteTs: null,
  };
}

type Ev = {
  ts: string; day: string; snapshot_id: number | null; type: string;
  car_id: string | null; brand: string | null; model: string | null;
  field: string | null; old_value: string | null; new_value: string | null;
  pct: number | null; details: Record<string, unknown> | null;
  _so?: string; _sn?: string; // revert signatures (old/new full value)
};

type CarInfo = { brand: string | null; model: string | null; fuel: string | null; cfg?: string | null; label?: string | null };

// ---------------------------------------------------------------- helpers
const DAY_MS = 86_400_000;
const dayNum = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / DAY_MS;
const numDay = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const tsHours = (ts: string) =>
  Date.UTC(+ts.slice(0, 4), +ts.slice(5, 7) - 1, +ts.slice(8, 10), +ts.slice(11, 13)) / 3600_000;
const pctOf = (o: number, n: number) => (o ? Math.round(((n - o) / o) * 10000) / 100 : null);
const fmtNum = (v: number | null) => (v === null || v === undefined ? null : String(v));
const modelKey = (b: string | null, m: string | null) => `${b ?? ""}\u0001${m ?? ""}`;

const TERM_RE = /^b2[bc]_(\d+)$/;
function termPrices(pj: string | null, terms: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  if (!pj) return out;
  let p: Record<string, number>;
  try {
    p = JSON.parse(pj);
  } catch {
    return out;
  }
  const ts = terms ? new Set(terms.split(",")) : null;
  for (const k of Object.keys(p)) {
    const m = TERM_RE.exec(k);
    if (!m) continue;
    if (ts && !ts.has(m[1])) continue;
    out[k] = p[k];
  }
  return out;
}

// ---------------------------------------------------------------- main
export function runTimeline(
  db: DatabaseSync,
  opts: { full?: boolean; minTouchedTs?: string | null; quiet?: boolean } = {},
): TimelineResult {
  const t0 = Date.now();
  db.exec("CREATE TABLE IF NOT EXISTS ingest_timeline_state (key TEXT PRIMARY KEY, value TEXT)");

  const pending = getMeta("timeline_pending_from", db);
  let minTouched = opts.minTouchedTs ?? null;
  if (pending && (!minTouched || pending < minTouched)) minTouched = pending;

  // checkpoint
  let cpDay: string | null = null;
  let state = emptyState();
  if (!opts.full) {
    const cpRow = db.prepare("SELECT value FROM ingest_timeline_state WHERE key = 'state'").get() as
      | { value: string }
      | undefined;
    const cpMeta = getMeta("timeline_checkpoint", db);
    if (cpRow && cpMeta) {
      try {
        const cp = JSON.parse(cpMeta);
        state = { ...emptyState(), ...JSON.parse(cpRow.value) };
        cpDay = cp.day ?? null;
      } catch {
        cpDay = null;
        state = emptyState();
      }
    }
  }
  if (cpDay && minTouched && minTouched.slice(0, 10) <= cpDay) {
    // backfill older than the checkpoint -> full rebuild
    cpDay = null;
    state = emptyState();
  }
  const mode: TimelineResult["mode"] = cpDay ? "incremental" : "full";

  const snaps = db
    .prepare("SELECT id, ts, day, complete, n_cars, has_variants FROM snapshots WHERE (? IS NULL OR day > ?) ORDER BY ts")
    .all(cpDay, cpDay) as { id: number; ts: string; day: string; complete: number; n_cars: number; has_variants: number }[];
  if (!snaps.length) {
    if (pending) setMeta("timeline_pending_from", "", db);
    return { mode: "none", events_new: 0, daily_rows: 0, from_day: null, suppressed: {} };
  }
  const lastDay = snaps[snaps.length - 1].day;

  // days that have at least one complete snapshot (no interpolation on those days)
  const completeDays = new Set(
    (db.prepare("SELECT DISTINCT day FROM snapshots WHERE complete = 1").all() as { day: string }[]).map((r) => r.day),
  );

  const cars = new Map<string, CarInfo>();
  for (const r of db.prepare("SELECT car_id, brand, model, fuel, config_id, trim_name, equipment_line FROM cars").iterate() as Iterable<any>) {
    cars.set(r.car_id, {
      brand: r.brand, model: r.model, fuel: r.fuel, cfg: r.config_id ?? r.car_id,
      label: [r.trim_name, r.equipment_line].filter(Boolean).join(" · ") || null,
    });
  }
  const info = (id: string): CarInfo => cars.get(id) ?? { brand: null, model: null, fuel: null };

  // live structures from state
  const last = new Map(Object.entries(state.last));
  const dly = new Map(Object.entries(state.dly));
  const confirmed = new Set(state.confirmed);
  const missing = new Map(Object.entries(state.missing));
  const everConfirmed = new Set(state.everConfirmed);
  const brandsEver = new Set(state.brandsEver);
  const modelsEver = new Set(state.modelsEver);
  const configsEver = new Set(state.configsEver ?? []);
  const promos = new Map(Object.entries(state.promos));
  const everPromos = new Set(state.everPromos);
  let baseline = state.baseline;
  let recentN = state.recentN.slice();
  let glitchRun = state.glitchRun ?? 0;
  let glitchFirst = state.glitchFirst ?? null;
  let lastCompleteTs = state.lastCompleteTs;
  let lastHadVariants = state.lastHadVariants ?? false;
  const brandCnt = new Map<string, number>();
  const modelCnt = new Map<string, number>();
  // configuration (FINN card) presence: listed while at least one of its colours is listed
  const configCnt = new Map<string, number>();
  const cfgLabel = (c: CarInfo) => (c.label ? { label: c.label } : {});
  const incCfg = (c: CarInfo, s: { ts: string; id: number } | null, extra: Record<string, unknown> = {}) => {
    if (!c.cfg) return;
    const n = (configCnt.get(c.cfg) ?? 0) + 1;
    configCnt.set(c.cfg, n);
    if (n === 1 && s) ev(s, "config_added", c.cfg, c.brand, c.model, null, null, null, null, { new_ever: !configsEver.has(c.cfg), ...cfgLabel(c), ...extra });
    configsEver.add(c.cfg);
  };
  for (const id of confirmed) {
    incCfg(info(id), null);
    const c = info(id);
    if (c.brand) brandCnt.set(c.brand, (brandCnt.get(c.brand) ?? 0) + 1);
    const mk = modelKey(c.brand, c.model);
    modelCnt.set(mk, (modelCnt.get(mk) ?? 0) + 1);
  }

  const events: Ev[] = [];
  const dailyRows: (string | number | null)[][] = [];
  const suppressed: Record<string, number> = {};
  const sup = (k: string, n = 1) => (suppressed[k] = (suppressed[k] ?? 0) + n);

  const ev = (
    s: { ts: string; id: number | null }, type: string, carId: string | null,
    brand: string | null, model: string | null, field: string | null,
    oldV: string | null, newV: string | null, pct: number | null, details: Record<string, unknown> | null,
  ): Ev => {
    const e: Ev = {
      ts: s.ts, day: s.ts.slice(0, 10), snapshot_id: s.id, type, car_id: carId, brand, model,
      field, old_value: oldV, new_value: newV, pct, details,
    };
    events.push(e);
    return e;
  };

  // per-day accumulators
  type Acc = {
    n: number; avMin: number | null; avMax: number | null; out: number; in: number;
    av: number | null; vals: (number | string | null)[]; card: boolean;
  };
  let curDay: string | null = null;
  let acc = new Map<string, Acc>();

  const flushDay = () => {
    if (curDay === null) return;
    const dn = dayNum(curDay);
    for (const [id, a] of acc) {
      const c = info(id);
      const prev = dly.get(id);
      if (prev) {
        const gap = dn - dayNum(prev.day) - 1; // missing whole days
        let ok = gap >= 1 && gap <= MAX_INTERP_GAP;
        // a complete snapshot inside the gap without this offer = genuinely absent, not a data gap
        for (let k = 1; ok && k <= gap; k++) if (completeDays.has(numDay(dayNum(prev.day) + k))) ok = false;
        if (ok) {
          for (let k = 1; k <= gap; k++) {
            const d = numDay(dayNum(prev.day) + k);
            let av: number | null = null;
            if (prev.av !== null && a.av !== null) av = Math.round(prev.av + ((a.av - prev.av) * k) / (gap + 1));
            else av = prev.av;
            dailyRows.push([d, id, c.brand, c.model, c.fuel, 0, av, av, av, 0, 0, ...prev.vals, 1, a.card ? 1 : 0]);
          }
        }
      }
      dailyRows.push([curDay, id, c.brand, c.model, c.fuel, a.n, a.av, a.avMin, a.avMax, a.out, a.in, ...a.vals, 0, a.card ? 1 : 0]);
      dly.set(id, { day: curDay, av: a.av, vals: a.vals });
    }
    acc = new Map();
  };

  let checkpointJson: string | null = null;
  let checkpointDay: string | null = null;
  const serialize = (): string =>
    JSON.stringify({
      last: Object.fromEntries(last), dly: Object.fromEntries(dly), confirmed: [...confirmed],
      missing: Object.fromEntries(missing), everConfirmed: [...everConfirmed], brandsEver: [...brandsEver],
      modelsEver: [...modelsEver], configsEver: [...configsEver], promos: Object.fromEntries(promos), everPromos: [...everPromos],
      baseline, recentN, glitchRun, glitchFirst, lastCompleteTs, lastHadVariants,
    } satisfies State);

  const obsStmt = db.prepare(
    `SELECT car_id, availability, min_b2c, min_b2b, ${TERM_COLS.join(",")}, msrp, lead_days, label,
            dp_min_b2c, CASE dp_source WHEN 'derived' THEN 1 WHEN 'api' THEN 0 END dp_derived,
            groups, terms, prices_json, list_price, shown_as FROM obs WHERE snapshot_id = ?`,
  );

  const removeConfirmed = (id: string, m: Missing, s: { ts: string; id: number }) => {
    confirmed.delete(id);
    missing.delete(id);
    const c = info(id);
    const at = { ts: m.ts, id: m.sid };
    ev(at, "car_removed", id, c.brand, c.model, null, null, null, null, {
      last_seen: last.get(id)?.ts ?? null, last_availability: last.get(id)?.av ?? null, confirmed_ts: s.ts,
    });
    if (c.brand) {
      const n = (brandCnt.get(c.brand) ?? 1) - 1;
      brandCnt.set(c.brand, n);
      if (n <= 0) {
        brandCnt.delete(c.brand);
        ev(at, "brand_removed", null, c.brand, null, null, null, null, null, { confirmed_ts: s.ts });
      }
    }
    const mk = modelKey(c.brand, c.model);
    const n = (modelCnt.get(mk) ?? 1) - 1;
    modelCnt.set(mk, n);
    if (n <= 0) {
      modelCnt.delete(mk);
      ev(at, "model_removed", null, c.brand, c.model, null, null, null, null, { confirmed_ts: s.ts });
    }
    if (c.cfg) {
      const k = (configCnt.get(c.cfg) ?? 1) - 1;
      configCnt.set(c.cfg, k);
      if (k <= 0) {
        configCnt.delete(c.cfg);
        ev(at, "config_removed", c.cfg, c.brand, c.model, null, null, null, null, { confirmed_ts: s.ts, ...cfgLabel(c) });
      }
    }
  };

  let prevSnapTs: string | null = null;
  for (const s of snaps) {
    if (s.day !== curDay) {
      flushDay();
      if (s.day === lastDay && curDay !== null && curDay !== lastDay) {
        // state at the end of the last fully processed day
        checkpointJson = serialize();
        checkpointDay = curDay;
      }
      curDay = s.day;
    }
    const rows = obsStmt.all(s.id) as any[];
    const present = new Set<string>();
    const prevTs = new Map<string, string>();
    const groupCount = new Map<string, number>();

    for (const r of rows) {
      const id: string = r.car_id;
      present.add(id);
      const c = info(id);
      const pk = (r.prices_json ?? "") + "|" + (r.terms ?? "");
      const p = last.get(id);
      if (p) prevTs.set(id, p.ts);
      const isVar = r.shown_as !== null && r.shown_as !== undefined;
      if (p && (isVar || p.v)) {
        // ---- colour variant involved: only the colour-picker price and stock are comparable
        const gapH = tsHours(s.ts) - tsHours(p.ts);
        const gapInfo = gapH > 48 ? { gap_hours: gapH } : null;
        const lp: number | null = r.list_price ?? null;
        if (p.lp != null && lp != null && p.lp !== lp) {
          const e = ev(s, "price_change", id, c.brand, c.model, "min_b2c", fmtNum(p.lp), fmtNum(lp), pctOf(p.lp, lp), { source: "color_list", ...gapInfo });
          e._so = "lp" + p.lp;
          e._sn = "lp" + lp;
        }
        if (p.av !== null && r.availability !== null) {
          if (p.av > 0 && r.availability === 0)
            ev(s, "sold_out", id, c.brand, c.model, "availability", String(p.av), "0", null, gapInfo);
          else if (p.av === 0 && r.availability > 0)
            ev(s, "back_in_stock", id, c.brand, c.model, "availability", "0", String(r.availability), null, gapInfo);
        }
      } else if (p) {
        // ---- value changes vs previous observation of this offer
        const gapH = tsHours(s.ts) - tsHours(p.ts);
        const gapInfo = gapH > 48 ? { gap_hours: gapH } : null;
        if (p.pk !== pk) {
          const po = termPrices(p.pk.slice(0, p.pk.lastIndexOf("|")) || null, p.terms);
          const no = termPrices(r.prices_json, r.terms);
          const changes: Record<string, [number, number]> = {};
          let best: string | null = null;
          let bestAbs = -1;
          for (const k of Object.keys(no)) {
            if (k in po && po[k] !== no[k]) {
              changes[k] = [po[k], no[k]];
              const a = Math.abs(pctOf(po[k], no[k]) ?? 0);
              if (a > bestAbs || (a === bestAbs && k.startsWith("b2c") && !best?.startsWith("b2c"))) {
                bestAbs = a;
                best = k;
              }
            }
          }
          const minChanged = p.min !== null && r.min_b2c !== null && p.min !== r.min_b2c;
          if (minChanged || best) {
            const details: Record<string, unknown> = { changes, ...gapInfo };
            if (minChanged) details.min_b2c = [p.min, r.min_b2c];
            if (!best) details.reason = "terms";
            const field = minChanged ? "min_b2c" : best!;
            const o = minChanged ? p.min! : changes[best!][0];
            const n = minChanged ? r.min_b2c : changes[best!][1];
            const e = ev(s, "price_change", id, c.brand, c.model, field, fmtNum(o), fmtNum(n), pctOf(o, n), details);
            e._so = JSON.stringify([p.min, po]);
            e._sn = JSON.stringify([r.min_b2c, no]);
          }
          if (p.terms !== r.terms && p.terms !== null && r.terms !== null) {
            const e = ev(s, "terms_change", id, c.brand, c.model, "terms", p.terms, r.terms, null, gapInfo);
            e._so = p.terms;
            e._sn = r.terms;
          }
        }
        if (p.msrp !== null && r.msrp !== null && Math.abs(p.msrp - r.msrp) > 0.005) {
          const e = ev(s, "msrp_change", id, c.brand, c.model, "msrp", fmtNum(p.msrp), fmtNum(r.msrp), pctOf(p.msrp, r.msrp), gapInfo);
          e._so = String(p.msrp);
          e._sn = String(r.msrp);
        }
        if (p.label !== r.label) {
          const e = ev(s, "label_change", id, c.brand, c.model, "label", p.label, r.label, null, gapInfo);
          e._so = p.label ?? "";
          e._sn = r.label ?? "";
        }
        if (p.av !== null && r.availability !== null) {
          if (p.av > 0 && r.availability === 0)
            ev(s, "sold_out", id, c.brand, c.model, "availability", String(p.av), "0", null, gapInfo);
          else if (p.av === 0 && r.availability > 0)
            ev(s, "back_in_stock", id, c.brand, c.model, "availability", "0", String(r.availability), null, gapInfo);
        }
      }
      // ---- daily accumulation (units vs previous obs, incl. previous day)
      let a = acc.get(id);
      if (!a) {
        a = { n: 0, avMin: null, avMax: null, out: 0, in: 0, av: null, vals: [], card: false };
        acc.set(id, a);
      }
      const av: number | null = r.availability;
      // only between consecutive observations: a stock difference across a long absence (offer
      // relisted, colour visible again after months) is not demand
      if (p && p.av !== null && av !== null && tsHours(s.ts) - tsHours(p.ts) <= UNITS_MAX_GAP_H) {
        if (av < p.av) a.out += p.av - av;
        else if (av > p.av) a.in += av - p.av;
      }
      a.n++;
      if (!isVar) a.card = true;
      if (av !== null) {
        a.avMin = a.avMin === null ? av : Math.min(a.avMin, av);
        a.avMax = a.avMax === null ? av : Math.max(a.avMax, av);
      }
      a.av = av;
      a.vals = DAILY_VALS.map((k) => r[k] ?? null);

      if (isVar && p) {
        // keep the last full (listed) values so that a return to the card compares like with like
        last.set(id, { ...p, ts: s.ts, av, lp: r.list_price ?? null, v: true });
      } else {
        last.set(id, { ts: s.ts, av, min: r.min_b2c, msrp: r.msrp, label: r.label, terms: r.terms, pk, lp: r.list_price ?? null, v: isVar });
      }
      if (r.groups) for (const g of String(r.groups).split(",")) groupCount.set(g, (groupCount.get(g) ?? 0) + 1);
    }

    // ---- presence (complete snapshots only)
    if (s.complete) {
      const sorted = recentN.slice().sort((x, y) => x - y);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
      let glitch = recentN.length >= 3 && present.size < GLITCH_RATIO * median;
      let acceptedFrom: { ts: string; sid: number } | null = null;
      if (glitch) {
        if (glitchRun === 0) glitchFirst = { ts: s.ts, sid: s.id };
        if (++glitchRun > MAX_GLITCH_RUN) {
          // persistent drop -> accept as the new normal; removals date back to the first low snapshot
          glitch = false;
          recentN = [];
          acceptedFrom = glitchFirst;
        }
      }
      if (glitch) {
        sup("glitch_snapshots");
      } else {
        glitchRun = 0;
        glitchFirst = null;
        recentN.push(present.size);
        if (recentN.length > 6) recentN = recentN.slice(-6);
        const gapDays = lastCompleteTs ? Math.round((tsHours(s.ts) - tsHours(lastCompleteTs)) / 24) : 0;
        const gapInfo = gapDays >= 2 ? { gap_days: gapDays } : {};
        if (!baseline) {
          for (const id of present) {
            confirmed.add(id);
            everConfirmed.add(id);
            const c = info(id);
            if (c.brand) {
              brandCnt.set(c.brand, (brandCnt.get(c.brand) ?? 0) + 1);
              brandsEver.add(c.brand);
            }
            const mk = modelKey(c.brand, c.model);
            modelCnt.set(mk, (modelCnt.get(mk) ?? 0) + 1);
            modelsEver.add(mk);
            incCfg(c, null);
          }
          for (const [g, n] of groupCount) {
            promos.set(g, { n, miss: 0, missTs: null, missSid: null });
            everPromos.add(g);
          }
          baseline = true;
        } else {
          // removals (debounced)
          for (const id of [...confirmed]) {
            if (present.has(id)) continue;
            // snapshot without colour data: offers last seen only as colour variant can't be judged
            if (!s.has_variants && last.get(id)?.v) continue;
            let m = missing.get(id);
            if (!m) {
              m = acceptedFrom ? { n: 0, ts: acceptedFrom.ts, sid: acceptedFrom.sid } : { n: 0, ts: s.ts, sid: s.id };
              missing.set(id, m);
            }
            m.n++;
            if (m.n >= REMOVE_DEBOUNCE) removeConfirmed(id, m, s);
          }
          // additions
          for (const id of present) {
            if (missing.has(id)) {
              missing.delete(id); // flapped back: removal cancelled
              sup("removal_cancelled");
            }
            if (confirmed.has(id)) continue;
            confirmed.add(id);
            const c = info(id);
            if (s.has_variants && !lastHadVariants && last.get(id)?.v) {
              // first snapshot with colour data after one without: variants become visible, they weren't added
              everConfirmed.add(id);
              if (c.brand) { brandCnt.set(c.brand, (brandCnt.get(c.brand) ?? 0) + 1); brandsEver.add(c.brand); }
              const mk0 = modelKey(c.brand, c.model);
              modelCnt.set(mk0, (modelCnt.get(mk0) ?? 0) + 1);
              modelsEver.add(mk0);
              incCfg(c, null);
              sup("variants_appeared");
              continue;
            }
            const relisted = everConfirmed.has(id);
            everConfirmed.add(id);
            // availability = opening stock (inflow "newly listed" on the demand tab)
            ev(s, "car_added", id, c.brand, c.model, null, null, null, null, { availability: last.get(id)?.av ?? null, ...(relisted ? { relisted: true, absent_hours: prevTs.has(id) ? tsHours(s.ts) - tsHours(prevTs.get(id)!) : null } : {}), ...gapInfo });
            if (c.brand) {
              const n = (brandCnt.get(c.brand) ?? 0) + 1;
              brandCnt.set(c.brand, n);
              if (n === 1) {
                ev(s, "brand_added", null, c.brand, null, null, null, null, null, { new_ever: !brandsEver.has(c.brand), ...gapInfo });
                brandsEver.add(c.brand);
              }
            }
            const mk = modelKey(c.brand, c.model);
            const n = (modelCnt.get(mk) ?? 0) + 1;
            modelCnt.set(mk, n);
            if (n === 1) {
              ev(s, "model_added", null, c.brand, c.model, null, null, null, null, { new_ever: !modelsEver.has(mk), ...gapInfo });
              modelsEver.add(mk);
            }
            incCfg(c, s, gapInfo);
          }
          // promos (debounced end)
          for (const [g, st] of [...promos]) {
            if (groupCount.has(g)) {
              st.n = groupCount.get(g)!;
              st.miss = 0;
              st.missTs = null;
              st.missSid = null;
              continue;
            }
            if (st.miss === 0) {
              st.missTs = s.ts;
              st.missSid = s.id;
            }
            st.miss++;
            if (st.miss >= REMOVE_DEBOUNCE) {
              ev({ ts: st.missTs!, id: st.missSid }, "promo_ended", null, null, null, g, null, null, null, { n_cars: st.n, confirmed_ts: s.ts });
              promos.delete(g);
            }
          }
          for (const [g, n] of groupCount) {
            if (promos.has(g)) continue;
            promos.set(g, { n, miss: 0, missTs: null, missSid: null });
            ev(s, "promo_started", null, null, null, g, null, null, null, { n_cars: n, new_ever: !everPromos.has(g), ...gapInfo });
            everPromos.add(g);
          }
        }
        lastCompleteTs = s.ts;
        lastHadVariants = !!s.has_variants;
      }
    }
    prevSnapTs = s.ts;
  }
  flushDay();
  void prevSnapTs;

  // ---- noise suppression
  // Events near the end of the checkpoint day (incl. already suppressed ones) are carried in the
  // checkpoint ("tail") so that incremental runs pair exactly like a full rebuild.
  type CEv = Ev & { _carried?: boolean; _dropped?: boolean };
  const carried: CEv[] = [];
  if (cpDay) {
    const row = db.prepare("SELECT value FROM ingest_timeline_state WHERE key = 'tail'").get() as
      | { value: string }
      | undefined;
    if (row) for (const e of JSON.parse(row.value) as CEv[]) carried.push({ ...e, _carried: true });
  }
  const all: CEv[] = [...carried, ...events];
  const dropped = new Set<CEv>(carried.filter((e) => e._dropped));
  const partner = new Map<CEv, CEv>();
  const pair = (a: CEv, b: CEv) => {
    dropped.add(a);
    dropped.add(b);
    partner.set(a, b);
    partner.set(b, a);
  };
  const byTs = (x: Ev, y: Ev) => (x.ts < y.ts ? -1 : x.ts > y.ts ? 1 : 0);

  // (1) A→B→A reverts within REVERT_WINDOW_H drop both events
  const byKey = new Map<string, CEv[]>();
  for (const e of all) {
    if (e._so === undefined || !e.car_id) continue;
    const k = e.type + "\u0001" + e.car_id;
    let l = byKey.get(k);
    if (!l) byKey.set(k, (l = []));
    l.push(e);
  }
  for (const l of byKey.values()) {
    l.sort(byTs);
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i], b = l[i + 1];
      if (dropped.has(a) || dropped.has(b)) continue;
      if (b._sn === a._so && tsHours(b.ts) - tsHours(a.ts) <= REVERT_WINDOW_H) {
        pair(a, b);
        sup("revert_" + a.type, 2);
        i++;
      }
    }
  }

  // (2) presence flapping: removed→added (short absence) or added→removed (short appearance)
  // within the family's window drops both events.
  const famOf = (t: string): [string, number, boolean] | null => {
    switch (t) {
      case "car_added": return ["car", PRESENCE_WINDOW_H.car, true];
      case "car_removed": return ["car", PRESENCE_WINDOW_H.car, false];
      case "model_added": return ["model", PRESENCE_WINDOW_H.model, true];
      case "model_removed": return ["model", PRESENCE_WINDOW_H.model, false];
      case "config_added": return ["config", PRESENCE_WINDOW_H.model, true];
      case "config_removed": return ["config", PRESENCE_WINDOW_H.model, false];
      case "brand_added": return ["brand", PRESENCE_WINDOW_H.brand, true];
      case "brand_removed": return ["brand", PRESENCE_WINDOW_H.brand, false];
      case "promo_started": return ["promo", PRESENCE_WINDOW_H.promo, true];
      case "promo_ended": return ["promo", PRESENCE_WINDOW_H.promo, false];
    }
    return null;
  };
  const entKey = (e: Ev, fam: string) =>
    fam + "\u0001" + (fam === "car" || fam === "config" ? e.car_id : fam === "brand" ? e.brand : fam === "model" ? modelKey(e.brand, e.model) : e.field);
  const pres = new Map<string, CEv[]>();
  for (const e of all) {
    const f = famOf(e.type);
    if (!f) continue;
    const k = entKey(e, f[0]);
    let l = pres.get(k);
    if (!l) pres.set(k, (l = []));
    l.push(e);
  }
  for (const l of pres.values()) {
    if (l.length < 2) continue;
    l.sort(byTs);
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i], b = l[i + 1];
      if (dropped.has(a) || dropped.has(b)) continue;
      const fa = famOf(a.type)!, fb = famOf(b.type)!;
      if (fa[2] === fb[2]) continue;
      if (tsHours(b.ts) - tsHours(a.ts) > fa[1]) continue;
 pair(a, b);
      sup(fa[2] ? "brief_" + fa[0] : "flap_" + fa[0], 2);
      // a dropped first-ever appearance hands new_ever on to the next kept added event
      if (fa[2] && a.details?.new_ever === true) {
        const nxt = l.slice(i + 2).find((e) => famOf(e.type)![2] && !e._carried);
        if (nxt) nxt.details = { ...(nxt.details ?? {}), new_ever: true };
      }
      i++;
    }
  }
  const finalEvents = events.filter((e) => !dropped.has(e));
  // carried events that were kept before but are suppressed now -> delete from the DB
  const carriedNowDropped = carried.filter((e) => !e._dropped && dropped.has(e));
  // new tail for the checkpoint
  let tailJson: string | null = null;
  if (checkpointDay) {
    const endH = tsHours(checkpointDay + " 23");
    const maxW = Math.max(REVERT_WINDOW_H, ...Object.values(PRESENCE_WINDOW_H)) + 1;
    const cpEnd = checkpointDay + " 23:59";
    const regenerated = (e: CEv) =>
      !!(e.details && typeof e.details.confirmed_ts === "string" && e.details.confirmed_ts > cpEnd);
    const tail = all
      .filter((e) => e.ts <= cpEnd && endH - tsHours(e.ts) <= maxW && !regenerated(e))
      .map((e) => {
        const { _carried, ...rest } = e;
        void _carried;
        // paired with an event the next run regenerates -> let that run pair it again
        const p = partner.get(e);
        const d = dropped.has(e) && !(p && (regenerated(p) || p.ts > cpEnd));
        return { ...rest, _dropped: d };
      });
    tailJson = JSON.stringify(tail);
  }

  // ---- write
  const insEv = db.prepare(
    `INSERT INTO events(ts, day, snapshot_id, type, car_id, brand, model, field, old_value, new_value, pct, details)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insDaily = db.prepare(
    `INSERT OR REPLACE INTO daily(${DAILY_COLS.join(",")}) VALUES(${DAILY_COLS.map(() => "?").join(",")})`,
  );
  finalEvents.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  let deleted = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (carriedNowDropped.length) {
      const del = db.prepare(
        `DELETE FROM events WHERE ts = ? AND type = ? AND coalesce(car_id,'') = ? AND coalesce(brand,'') = ?
           AND coalesce(model,'') = ? AND coalesce(field,'') = ?`,
      );
      for (const e of carriedNowDropped)
        deleted += Number(del.run(e.ts, e.type, e.car_id ?? "", e.brand ?? "", e.model ?? "", e.field ?? "").changes);
    }
    if (cpDay) {
      deleted += Number(db.prepare(
        `DELETE FROM events WHERE day > ? OR (details IS NOT NULL AND json_extract(details, '$.confirmed_ts') > ?)`,
      ).run(cpDay, cpDay + " 23:59").changes);
      db.prepare("DELETE FROM daily WHERE day > ?").run(cpDay);
    } else {
      db.exec("DELETE FROM events; DELETE FROM daily;");
    }
    for (const e of finalEvents) {
      insEv.run(
        e.ts, e.day, e.snapshot_id, e.type, e.car_id, e.brand, e.model, e.field, e.old_value, e.new_value, e.pct,
        e.details && Object.keys(e.details).length ? JSON.stringify(e.details) : null,
      );
    }
    for (const r of dailyRows) insDaily.run(...(r as never[]));
    if (checkpointJson && checkpointDay) {
      db.prepare(
        "INSERT INTO ingest_timeline_state(key, value) VALUES('state', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(checkpointJson);
      db.prepare(
        "INSERT INTO ingest_timeline_state(key, value) VALUES('tail', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(tailJson ?? "[]");
      setMeta(
        "timeline_checkpoint",
        JSON.stringify({ day: checkpointDay, built_at: new Date().toISOString(), mode, n_cars_state: last.size }),
        db,
      );
    } else if (!cpDay) {
      // full rebuild covering only one day: no completed day yet -> no checkpoint
      db.exec("DELETE FROM ingest_timeline_state");
      setMeta("timeline_checkpoint", "", db);
    }
    setMeta("timeline_pending_from", "", db);
    setMeta("timeline_suppressed", JSON.stringify({ mode, ...suppressed, at: new Date().toISOString() }), db);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  if (!opts.quiet) {
    console.log(
      `  timeline ${mode}: ${snaps.length} snapshots, ${finalEvents.length} events, ${dailyRows.length} daily rows, ` +
        `suppressed ${JSON.stringify(suppressed)} in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
    );
  }
  return { mode, events_new: Math.max(0, finalEvents.length - deleted), daily_rows: dailyRows.length, from_day: cpDay, suppressed };
}
