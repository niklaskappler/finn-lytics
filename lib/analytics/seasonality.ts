// (m) Seasonality & strategy shifts: everything by calendar month over the whole history.
//
// Data notes (also in the analysis caveats):
// - Feb–May 2025 runs were partial (coverage < 50 %): counts (offers, units, units out) are understated and are
//   hidden in charts for months with average coverage < 80 %; ratios (price index, leasing factor, shares) are kept.
// - Presence events (new / relisted / removed) need complete snapshots → only from June 2025 on.
// - Rates are normalised per observed day; units out only use days whose previous calendar day also has data
//   (after a gap the decrease of several days lands on one day).
// - Missing months (e.g. June 2026) stay gaps.
import { all, get } from "@/lib/db";
import type { Analysis, Block, Ctx } from "./types";
import { addDays, emptyResult, hasData, mean, round } from "./common";
import { seasonOf } from "./timing";

const COV_OK = 0.8;
const FEW_DAYS = 15;
const SEASONS = ["winter", "spring", "summer", "autumn"] as const;

type Month = {
  m: string;
  days: number; // days with daily rows
  cdays: number; // days with ≥ 1 complete snapshot
  cov: number | null;
  ok: boolean; // coverage ≥ 80 %
  offers: number | null; // avg offers per day
  units: number | null;
  uo: number | null; // units out per (gap-free) day
  uoDays: number;
  newPD: number | null; // first-time new offers per complete day
  relPD: number | null;
  remPD: number | null;
  cutRate: number | null; // per 1,000 offer-days
  upRate: number | null;
  idx: number | null; // like-for-like index, avg of month
  lf: number | null;
  red: number | null; // % offers labelled 'Reduziert'
  strike: number | null; // % offers with a strike-through price
  s6: number | null; s12: number | null; s24: number | null;
  lead: number | null; fast: number | null;
  tags: number | null; // distinct campaign tags seen
  raw: { od: number; uoSum: number; nNew: number; nRel: number; nRem: number; cuts: number; ups: number };
};
type Data = {
  months: Month[];
  dom: { d: number; uo: number | null; n: number }[];
  promo: { tag: string; peak: number; first: string; started: boolean; afterGap: boolean; byMonth: Map<string, number> }[];
  brands: { brand: string; y: Record<string, { os: number; us: number }> }[];
  years: string[];
};

const ym = (d: string) => d.slice(0, 7);
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};
const monthsBetween = (a: string, b: string) => {
  const out: string[] = [];
  for (let m = a; m <= b; m = nextMonth(m)) out.push(m);
  return out;
};
const div = (a: number, b: number) => (b ? a / b : null);

let cache: { key: string; value: Data } | null = null;

function compute(): Data {
  const key = JSON.stringify(get("SELECT (SELECT count(*) FROM daily_cmp) AS d, (SELECT max(day) FROM daily_cmp) AS md, (SELECT count(*) FROM events) AS e, (SELECT count(*) FROM snapshots) AS s"));
  if (cache && cache.key === key) return cache.value;

  // ---- per-month aggregates from daily
  const dm = all<{ m: string; days: number; od: number; units: number; lead: number | null; fast: number | null; lf: number | null; red: number; s6: number; s12: number; s24: number }>(
    `SELECT substr(day, 1, 7) AS m, count(DISTINCT day) AS days, count(*) AS od, sum(coalesce(availability, 0)) AS units,
            avg(lead_days) AS lead, 100.0 * sum(lead_days <= 14) / nullif(count(lead_days), 0) AS fast,
            avg(CASE WHEN b2c_12 > 0 AND msrp > 1000 THEN b2c_12 / msrp * 100 END) AS lf,
            100.0 * sum(label = 'Reduziert') / count(*) AS red,
            100.0 * sum(b2c_6 > 0) / count(*) AS s6, 100.0 * sum(b2c_12 > 0) / count(*) AS s12, 100.0 * sum(b2c_24 > 0) / count(*) AS s24
     FROM daily_cmp GROUP BY m ORDER BY m`,
  );
  const snapM = new Map(
    all<{ m: string; cov: number; cdays: number }>(
      "SELECT substr(day, 1, 7) AS m, avg(coverage) AS cov, count(DISTINCT CASE WHEN complete = 1 THEN day END) AS cdays FROM snapshots GROUP BY m",
    ).map((r) => [r.m, r]),
  );
  const evM = new Map(
    all<{ m: string; nNew: number; nRel: number; nRem: number; cuts: number; ups: number }>(
      `SELECT substr(day, 1, 7) AS m,
              sum(type = 'car_added' AND coalesce(json_extract(details, '$.relisted'), 0) = 0) AS nNew,
              sum(type = 'car_added' AND coalesce(json_extract(details, '$.relisted'), 0) = 1) AS nRel,
              sum(type = 'car_removed') AS nRem,
              sum(type = 'price_change' AND pct < 0) AS cuts, sum(type = 'price_change' AND pct > 0) AS ups
       FROM events WHERE type IN ('car_added', 'car_removed', 'price_change') GROUP BY m`,
    ).map((r) => [r.m, r]),
  );
  // ---- units out per day, only days whose previous calendar day has data (no gap pile-ups)
  const perDay = all<{ day: string; uo: number }>("SELECT day, sum(coalesce(units_out, 0)) AS uo FROM daily_cmp GROUP BY day ORDER BY day");
  const daySet = new Set(perDay.map((r) => r.day));
  const okMonth = (m: string) => (snapM.get(m)?.cov ?? 0) >= COV_OK;
  const uoM = new Map<string, { s: number; n: number }>();
  const domAcc = Array.from({ length: 31 }, () => ({ s: 0, n: 0 }));
  for (const r of perDay) {
    if (!daySet.has(addDays(r.day, -1)) || !okMonth(ym(r.day))) continue;
    const a = uoM.get(ym(r.day)) ?? { s: 0, n: 0 };
    a.s += r.uo; a.n++;
    uoM.set(ym(r.day), a);
    const d = domAcc[+r.day.slice(8, 10) - 1];
    d.s += r.uo; d.n++;
  }
  // ---- like-for-like index over all observed days (chain of day-over-day ratios of the same offer)
  const days = perDay.map((r) => r.day);
  const di = new Map(days.map((d, i) => [d, i]));
  const ls = new Float64Array(days.length), ln = new Uint32Array(days.length);
  const pr = all<{ car_id: string; day: string; p: number }>("SELECT car_id, day, min_b2c AS p FROM daily_cmp WHERE min_b2c > 0 ORDER BY car_id, day");
  for (let i = 1; i < pr.length; i++) {
    const a = pr[i - 1], b = pr[i];
    if (a.car_id !== b.car_id) continue;
    const ib = di.get(b.day)!;
    if (di.get(a.day)! !== ib - 1) continue;
    const r = Math.min(2, Math.max(0.5, b.p / a.p));
    ls[ib] += Math.log(r); ln[ib]++;
  }
  const idxM = new Map<string, number[]>();
  let idx = 100;
  days.forEach((d, i) => {
    if (i > 0 && ln[i]) idx *= Math.exp(ls[i] / ln[i]);
    const a = idxM.get(ym(d)) ?? [];
    a.push(idx);
    idxM.set(ym(d), a);
  });
  // ---- strike-through share & campaign tags from one snapshot per day (the most complete one)
  const sd = all<{ day: string; groups: string | null; old: number; n: number }>(
    `WITH ds AS (SELECT day, id, max(n_cars) AS nc FROM snapshots GROUP BY day)
     SELECT ds.day, o.groups, instr(coalesce(o.prices_json, ''), '_old"') > 0 AS old, count(*) AS n
     FROM obs o JOIN ds ON o.snapshot_id = ds.id GROUP BY ds.day, o.groups, old`,
  );
  const strikeM = new Map<string, { n: number; old: number }>();
  const tagDay = new Map<string, Map<string, number>>(); // tag -> day -> offers
  for (const r of sd) {
    const s = strikeM.get(ym(r.day)) ?? { n: 0, old: 0 };
    s.n += r.n;
    if (r.old) s.old += r.n;
    strikeM.set(ym(r.day), s);
    for (const g of (r.groups ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
      const m = tagDay.get(g) ?? tagDay.set(g, new Map()).get(g)!;
      m.set(r.day, (m.get(r.day) ?? 0) + r.n);
    }
  }
  const firstDataMonth = dm[0]?.m ?? "";
  const dayMonths = new Set(dm.map((r) => r.m));
  const promo = [...tagDay.entries()].map(([tag, m]) => {
    const byMonth = new Map<string, number>();
    for (const [d, n] of m) byMonth.set(ym(d), Math.max(byMonth.get(ym(d)) ?? 0, n));
    const first = [...m.keys()].sort()[0];
    const fm = ym(first), prevM = fm.slice(5) === "01" ? `${+fm.slice(0, 4) - 1}-12` : `${fm.slice(0, 4)}-${String(+fm.slice(5) - 1).padStart(2, "0")}`;
    // first seen right after a month without data → may have started during the gap
    const afterGap = !dayMonths.has(prevM);
    return { tag, peak: Math.max(...byMonth.values()), first, started: fm !== firstDataMonth && !afterGap, afterGap: fm !== firstDataMonth && afterGap, byMonth };
  });
  const tagsM = new Map<string, number>();
  for (const p of promo) for (const m of p.byMonth.keys()) tagsM.set(m, (tagsM.get(m) ?? 0) + 1);

  // ---- assemble months (incl. missing ones as empty rows)
  const dmMap = new Map(dm.map((r) => [r.m, r]));
  const allMonths = dm.length ? monthsBetween(dm[0].m, dm[dm.length - 1].m) : [];
  const idxAvg = new Map([...idxM.entries()].map(([m, xs]) => [m, mean(xs)]));
  const months: Month[] = allMonths.map((m) => {
    const d = dmMap.get(m), s = snapM.get(m), e = evM.get(m), st = strikeM.get(m), u = uoM.get(m);
    const ok = (s?.cov ?? 0) >= COV_OK;
    const cd = s?.cdays ?? 0;
    return {
      m, days: d?.days ?? 0, cdays: cd, cov: s ? s.cov : null, ok,
      offers: d && ok ? d.od / d.days : null,
      units: d && ok ? d.units / d.days : null,
      uo: u && u.n ? u.s / u.n : null, uoDays: u?.n ?? 0,
      newPD: e && cd ? e.nNew / cd : null,
      relPD: e && cd ? e.nRel / cd : null,
      remPD: e && cd ? e.nRem / cd : null,
      cutRate: e && d ? (e.cuts / d.od) * 1000 : null,
      upRate: e && d ? (e.ups / d.od) * 1000 : null,
      idx: idxAvg.get(m) ?? null,
      lf: d?.lf ?? null, red: d ? d.red : null,
      strike: st ? (st.old / st.n) * 100 : null,
      s6: d ? d.s6 : null, s12: d ? d.s12 : null, s24: d ? d.s24 : null,
      lead: d?.lead ?? null, fast: d?.fast ?? null,
      tags: tagsM.get(m) ?? null,
      raw: { od: d?.od ?? 0, uoSum: u?.s ?? 0, nNew: e?.nNew ?? 0, nRel: e?.nRel ?? 0, nRem: e?.nRem ?? 0, cuts: e?.cuts ?? 0, ups: e?.ups ?? 0 },
    };
  });
  const dom = domAcc.map((x, i) => ({ d: i + 1, uo: x.n ? x.s / x.n : null, n: x.n }));
  // ---- brand mix by year (share of offer-days and unit-days)
  const by = all<{ y: string; brand: string; od: number; u: number }>(
    "SELECT substr(day, 1, 4) AS y, brand, count(*) AS od, sum(coalesce(availability, 0)) AS u FROM daily_cmp GROUP BY y, brand",
  );
  const years = [...new Set(by.map((r) => r.y))].sort();
  const tot = new Map(years.map((y) => [y, { od: 0, u: 0 }]));
  for (const r of by) { const x = tot.get(r.y)!; x.od += r.od; x.u += r.u; }
  const bm = new Map<string, Record<string, { os: number; us: number }>>();
  for (const r of by) {
    const o = bm.get(r.brand) ?? bm.set(r.brand, {}).get(r.brand)!;
    o[r.y] = { os: (r.od / (tot.get(r.y)!.od || 1)) * 100, us: (r.u / (tot.get(r.y)!.u || 1)) * 100 };
  }
  const brands = [...bm.entries()].map(([brand, y]) => ({ brand, y }));
  const value = { months, dom, promo, brands, years };
  cache = { key, value };
  return value;
}

// ---------------------------------------------------------------- aggregation over month sets
type Agg = { months: number; uo: number | null; newPD: number | null; remPD: number | null; relShare: number | null; cutRate: number | null; upRate: number | null; lf: number | null; lead: number | null; red: number | null; strike: number | null; offers: number | null; units: number | null; s6: number | null };
function agg(ms: Month[]): Agg {
  const okM = ms.filter((m) => m.ok && m.days > 0);
  const avg = (f: (m: Month) => number | null, w: (m: Month) => number = (m) => m.days) => {
    let s = 0, n = 0;
    for (const m of okM) { const v = f(m); if (v != null) { s += v * w(m); n += w(m); } }
    return n ? s / n : null;
  };
  const sum = (f: (m: Month) => number) => okM.reduce((a, m) => a + f(m), 0);
  const cd = sum((m) => m.cdays), od = sum((m) => m.raw.od);
  const nNew = sum((m) => m.raw.nNew), nRel = sum((m) => m.raw.nRel);
  return {
    months: okM.length,
    uo: div(sum((m) => m.raw.uoSum), sum((m) => m.uoDays)),
    newPD: div(nNew, cd), remPD: div(sum((m) => m.raw.nRem), cd),
    relShare: div(nRel * 100, nNew + nRel),
    cutRate: od ? (sum((m) => m.raw.cuts) / od) * 1000 : null,
    upRate: od ? (sum((m) => m.raw.ups) / od) * 1000 : null,
    lf: avg((m) => m.lf), lead: avg((m) => m.lead), red: avg((m) => m.red), strike: avg((m) => m.strike),
    offers: avg((m) => m.offers), units: avg((m) => m.units), s6: avg((m) => m.s6),
  };
}
const seasonYear = (m: string) => {
  const y = +m.slice(0, 4), mo = +m.slice(5, 7), s = seasonOf(mo);
  if (s !== "winter") return { s, label: String(y) };
  const y0 = mo === 12 ? y : y - 1;
  return { s, label: `${y0}/${String(y0 + 1).slice(2)}` };
};

// ---------------------------------------------------------------- analysis
export const seasonality: Analysis = {
  slug: "seasonality",
  glossary: ["seasonality", "like_for_like_index", "units_out", "relisting", "leasing_factor", "strike_discount", "promo_group", "term_price", "lead_time", "mix_effect", "snapshot_coverage", "data_gaps", "event_timing"],
  run(_p, ctx: Ctx) {
    const { t, fmt } = ctx;
    if (!hasData()) return emptyResult(t);
    const D = compute();
    const M = D.months;
    if (!M.length) return emptyResult(t);
    const r1 = (v: number | null, d = 1) => round(v, d);
    const ml = (m: string) => m; // 'YYYY-MM' is readable in both languages
    const flagOf = (m: Month) =>
      [!m.days ? t("analytics.seasonality.flag.missing") : "", m.days && !m.ok ? t("analytics.seasonality.flag.partial", { cov: fmt.pct((m.cov ?? 0) * 100, false) }) : "", m.days && m.days < FEW_DAYS ? t("analytics.seasonality.flag.few", { n: m.days }) : "", m.days && !m.cdays ? t("analytics.seasonality.flag.noPresence") : ""].filter(Boolean).join(", ");
    const rows = M.map((m, i) => {
      const prev = M[i - 1];
      const ly = M.find((x) => x.m === `${+m.m.slice(0, 4) - 1}${m.m.slice(4)}`);
      return {
        month: ml(m.m),
        offers: r1(m.offers, 0), units: r1(m.units, 0), uo: r1(m.uo, 0),
        newPD: r1(m.newPD), relPD: r1(m.relPD), remPD: r1(m.remPD),
        cutRate: r1(m.cutRate), upRate: r1(m.upRate),
        idx: r1(m.idx), mom: m.idx != null && prev?.idx != null ? r1((m.idx / prev.idx - 1) * 100, 2) : null,
        yoy: m.idx != null && ly?.idx != null ? r1((m.idx / ly.idx - 1) * 100, 1) : null,
        lf: r1(m.lf, 2), red: r1(m.red), strike: r1(m.strike), s6: r1(m.s6), s12: r1(m.s12), s24: r1(m.s24),
        lead: r1(m.lead), fast: r1(m.fast), tags: m.tags, days: m.days, flag: flagOf(m),
      };
    });

    // seasons: per season-year and combined
    const sy = new Map<string, Month[]>();
    for (const m of M) { const k = seasonYear(m.m); const key = `${k.s}|${k.label}`; (sy.get(key) ?? sy.set(key, []).get(key)!).push(m); }
    const seasonRow = (label: string, a: Agg) => ({ label, months: a.months, offers: r1(a.offers, 0), units: r1(a.units, 0), uo: r1(a.uo, 0), newPD: r1(a.newPD), remPD: r1(a.remPD), relShare: r1(a.relShare), cutRate: r1(a.cutRate), lf: r1(a.lf, 2), lead: r1(a.lead), red: r1(a.red), strike: r1(a.strike) });
    const seasonRows = [
      ...SEASONS.map((s) => seasonRow(t(`analytics.timing.season.${s}`) + ` · ${t("analytics.seasonality.allYears")}`, agg(M.filter((m) => seasonOf(+m.m.slice(5, 7)) === s)))),
      ...[...sy.entries()].sort((a, b) => (a[1][0].m < b[1][0].m ? -1 : 1)).map(([k, ms]) => seasonRow(`${t(`analytics.timing.season.${k.split("|")[0]}`)} ${k.split("|")[1]}`, agg(ms))),
    ].filter((r) => r.months > 0);
    const yearAgg = Object.fromEntries(D.years.map((y) => [y, agg(M.filter((m) => m.m.startsWith(y)))]));

    // ---- takeaways
    const tk: string[] = [];
    const firstM = M.find((m) => m.days)!.m, lastM = M[M.length - 1].m;
    const missing = M.filter((m) => !m.days).map((m) => m.m);
    const partial = M.filter((m) => m.days && !m.ok).map((m) => m.m);
    tk.push(t("analytics.seasonality.tk.basis", { from: firstM, to: lastM, n: M.filter((m) => m.days).length, missing: missing.length ? missing.join(", ") : "–", partial: partial.length ? partial.join(", ") : "–" }));
    const y0 = D.years[0], y1 = D.years[D.years.length - 1];
    const A = yearAgg[y0], B = yearAgg[y1];
    const chg = (a: number | null, b: number | null) => (a && b != null ? fmt.pct((b / a - 1) * 100) : "–");
    if (y0 !== y1 && A.months && B.months) {
      tk.push(t("analytics.seasonality.tk.yearSize", { y0, y1, o0: fmt.num(A.offers, 0), o1: fmt.num(B.offers, 0), po: chg(A.offers, B.offers), u0: fmt.num(A.units, 0), u1: fmt.num(B.units, 0), pu: chg(A.units, B.units), m0: A.months, m1: B.months }));
      tk.push(t("analytics.seasonality.tk.yearDemand", { y0, y1, a: fmt.num(A.uo, 0), b: fmt.num(B.uo, 0), p: chg(A.uo, B.uo), n0: fmt.num(A.newPD), n1: fmt.num(B.newPD), r0: fmt.pct(A.relShare, false), r1: fmt.pct(B.relShare, false) }));
      tk.push(t("analytics.seasonality.tk.yearPricing", { y0, y1, c0: fmt.num(A.cutRate), c1: fmt.num(B.cutRate), l0: fmt.num(A.lf, 2), l1: fmt.num(B.lf, 2), red0: fmt.pct(A.red, false), red1: fmt.pct(B.red, false), s0: fmt.pct(A.strike, false), s1: fmt.pct(B.strike, false) }));
      tk.push(t("analytics.seasonality.tk.yearTerms", { y0, y1, a: fmt.pct(A.s6, false), b: fmt.pct(B.s6, false), l0: fmt.num(A.lead, 0), l1: fmt.num(B.lead, 0) }));
      const yoy = rows.filter((r) => r.yoy != null);
      if (yoy.length) tk.push(t("analytics.seasonality.tk.yoy", { list: yoy.map((r) => `${r.month} ${fmt.pct(r.yoy)}`).join(", ") }));
      const bd = D.brands.filter((b) => b.y[y0] && b.y[y1]).map((b) => ({ brand: b.brand, d: b.y[y1].os - b.y[y0].os })).sort((a, b) => b.d - a.d);
      const gone = D.brands.filter((b) => b.y[y0] && !b.y[y1] && b.y[y0].os >= 1).map((b) => b.brand);
      const added = D.brands.filter((b) => !b.y[y0] && b.y[y1] && b.y[y1].os >= 1).map((b) => b.brand);
      if (bd.length >= 2)
        tk.push(t("analytics.seasonality.tk.brands", { y0, y1, up: bd.slice(0, 3).map((b) => `${b.brand} ${fmt.num(b.d)} pp`).join(", "), down: bd.slice(-3).reverse().map((b) => `${b.brand} ${fmt.num(b.d)} pp`).join(", ") }) +
          (gone.length || added.length ? " " + t("analytics.seasonality.tk.brandsInOut", { gone: gone.join(", ") || "–", added: added.join(", ") || "–" }) : ""));
    }
    const W = agg(M.filter((m) => seasonOf(+m.m.slice(5, 7)) === "winter")), S = agg(M.filter((m) => seasonOf(+m.m.slice(5, 7)) === "summer"));
    if (W.months && S.months)
      tk.push(t("analytics.seasonality.tk.season", {
        uw: fmt.num(W.uo, 0), us: fmt.num(S.uo, 0), pu: chg(S.uo, W.uo),
        nw: fmt.num(W.newPD), ns: fmt.num(S.newPD), rw: fmt.num(W.remPD), rs: fmt.num(S.remPD),
        cw: fmt.num(W.cutRate), cs: fmt.num(S.cutRate), lw: fmt.num(W.lead, 0), ls: fmt.num(S.lead, 0), mw: W.months, ms: S.months,
      }));
    const domOk = D.dom.filter((d) => d.n >= 3 && d.uo != null);
    if (domOk.length > 20) {
      const avgD = mean(domOk.map((d) => d.uo!));
      const early = mean(domOk.filter((d) => d.d <= 5).map((d) => d.uo!)), late = mean(domOk.filter((d) => d.d >= 26).map((d) => d.uo!));
      tk.push(t("analytics.seasonality.tk.dom", { early: fmt.pct((early / avgD - 1) * 100), late: fmt.pct((late / avgD - 1) * 100), avg: fmt.num(avgD, 0) }));
    }
    const started = D.promo.filter((p) => p.started && p.peak >= 20).sort((a, b) => (a.first < b.first ? -1 : 1));
    if (started.length) tk.push(t("analytics.seasonality.tk.promo", { list: started.slice(-6).map((p) => `${p.tag} (${ym(p.first)}, max. ${p.peak})`).join("; ") }));
    const afterGap = D.promo.filter((p) => p.afterGap && p.peak >= 20).sort((a, b) => b.peak - a.peak);
    if (afterGap.length) tk.push(t("analytics.seasonality.tk.promoGap", { n: afterGap.length, list: afterGap.slice(0, 6).map((p) => `${p.tag} (${ym(p.first)}, max. ${p.peak})`).join("; ") }));
    tk.push(t("analytics.seasonality.tk.timing"));

    // ---- chart data
    const ch = rows;
    const topTags = [...D.promo].sort((a, b) => b.peak - a.peak).slice(0, 7);
    const promoData = M.map((m) => Object.fromEntries([["month", m.m], ...topTags.map((p, i) => ["p" + i, m.days ? (p.byMonth.get(m.m) ?? 0) : null])]));
    const startedRows = M.filter((m) => m.days).map((m) => {
      const s = D.promo.filter((p) => (p.started || p.afterGap) && ym(p.first) === m.m).sort((a, b) => b.peak - a.peak);
      const gap = s.some((p) => p.afterGap);
      return { month: m.m, n: s.length, tags: s.slice(0, 5).map((p) => `${p.tag} (${p.peak})`).join(", "), active: m.tags, flag: gap ? t("analytics.seasonality.flag.afterGap") : "" };
    }).filter((r) => r.n > 0);
    const brandRows = y0 !== y1
      ? D.brands
          .map((b) => ({ brand: b.brand, os0: r1(b.y[y0]?.os ?? 0), os1: r1(b.y[y1]?.os ?? 0), d: r1((b.y[y1]?.os ?? 0) - (b.y[y0]?.os ?? 0)), us0: r1(b.y[y0]?.us ?? 0), us1: r1(b.y[y1]?.us ?? 0), du: r1((b.y[y1]?.us ?? 0) - (b.y[y0]?.us ?? 0)) }))
          .filter((b) => Math.max(b.os0 ?? 0, b.os1 ?? 0) >= 0.5)
          .sort((a, b) => (b.d ?? 0) - (a.d ?? 0))
      : [];
    const sub = t("analytics.seasonality.c.monthSub");
    const blocks: Block[] = [
      { kind: "note", tone: "accent", title: t("analytics.seasonality.noteTitle"), info: "snapshot_coverage", text: t("analytics.seasonality.note", { cov: fmt.pct(COV_OK * 100, false) }), links: [{ href: "/insights?a=timing&period=season", label: t("analytics.seasonality.linkSeason") }, { href: "/insights?a=timing&period=year", label: t("analytics.seasonality.linkYear") }, { href: "/insights?a=timing&period=quarter", label: t("analytics.seasonality.linkQuarter") }] },
      { kind: "chart", title: t("analytics.seasonality.c.offers"), subtitle: sub, info: "availability", data: ch, x: "month", series: [{ key: "offers", label: t("analytics.seasonality.s.offers"), type: "bar", slot: 1 }] },
      { kind: "chart", title: t("analytics.seasonality.c.units"), subtitle: sub, info: "availability", data: ch, x: "month", series: [{ key: "units", label: t("analytics.seasonality.s.units"), type: "bar", slot: 2 }] },
      { kind: "chart", title: t("analytics.seasonality.c.flow"), subtitle: t("analytics.seasonality.c.flowSub"), info: "relisting", span: 2, data: ch, x: "month", series: [{ key: "newPD", label: t("analytics.s.newFirst"), type: "bar", slot: 2 }, { key: "relPD", label: t("analytics.s.relisted"), type: "bar", slot: 3 }, { key: "remPD", label: t("analytics.s.removed"), type: "bar", slot: 6 }] },
      { kind: "chart", title: t("analytics.seasonality.c.uo"), subtitle: t("analytics.seasonality.c.uoSub"), info: "units_out", data: ch, x: "month", series: [{ key: "uo", label: t("analytics.seasonality.s.uo"), type: "bar", slot: 1 }] },
      { kind: "chart", title: t("analytics.seasonality.c.dom"), subtitle: t("analytics.seasonality.c.domSub"), info: "units_out", data: D.dom.map((d) => ({ d: String(d.d), uo: d.n >= 3 ? r1(d.uo, 0) : null })), x: "d", series: [{ key: "uo", label: t("analytics.seasonality.s.uo"), type: "bar", slot: 1 }] },
      { kind: "chart", title: t("analytics.seasonality.c.idx"), subtitle: t("analytics.seasonality.c.idxSub"), info: "like_for_like_index", data: ch, x: "month", series: [{ key: "idx", label: t("analytics.seasonality.s.idx"), slot: 1 }] },
      { kind: "chart", title: t("analytics.seasonality.c.idxChg"), subtitle: t("analytics.seasonality.c.idxChgSub"), info: "like_for_like_index", data: ch, x: "month", format: "pct", series: [{ key: "mom", label: t("analytics.seasonality.s.mom"), type: "bar", slot: 1 }, { key: "yoy", label: t("analytics.seasonality.s.yoy"), type: "bar", slot: 4 }] },
      { kind: "chart", title: t("analytics.seasonality.c.cuts"), subtitle: t("analytics.seasonality.c.cutsSub"), info: "price_cut_rate", data: ch, x: "month", series: [{ key: "cutRate", label: t("analytics.s.cuts"), type: "bar", slot: 2 }, { key: "upRate", label: t("analytics.s.increases"), type: "bar", slot: 6 }] },
      { kind: "chart", title: t("analytics.seasonality.c.lf"), subtitle: t("analytics.seasonality.c.lfSub"), info: "leasing_factor", data: ch, x: "month", series: [{ key: "lf", label: t("analytics.col.factor"), slot: 1 }] },
      { kind: "chart", title: t("analytics.seasonality.c.disc"), subtitle: t("analytics.seasonality.c.discSub"), info: "strike_discount", data: ch, x: "month", format: "pct", series: [{ key: "red", label: t("analytics.seasonality.s.red"), slot: 2 }, { key: "strike", label: t("analytics.seasonality.s.strike"), slot: 5 }] },
      { kind: "chart", title: t("analytics.seasonality.c.promo"), subtitle: t("analytics.seasonality.c.promoSub"), info: "promo_group", data: promoData, x: "month", series: topTags.map((p, i) => ({ key: "p" + i, label: p.tag, slot: i + 1 })) },
      { kind: "chart", title: t("analytics.seasonality.c.terms"), subtitle: sub, info: "term_price", data: ch, x: "month", format: "pct", series: [{ key: "s6", label: t("analytics.common.months", { n: 6 }), slot: 1 }, { key: "s12", label: t("analytics.common.months", { n: 12 }), slot: 2 }, { key: "s24", label: t("analytics.common.months", { n: 24 }), slot: 3 }] },
      { kind: "chart", title: t("analytics.seasonality.c.lead"), subtitle: sub, info: "lead_time", data: ch, x: "month", series: [{ key: "lead", label: t("analytics.delivery.s.avg"), slot: 4 }] },
      {
        kind: "table", title: t("analytics.seasonality.t.season"), subtitle: t("analytics.seasonality.t.seasonSub"), info: "seasonality", span: 2, rows: seasonRows,
        columns: [
          { key: "label", label: t("analytics.seasonality.col.season") },
          { key: "months", label: t("analytics.seasonality.col.months"), fmt: "int" },
          { key: "offers", label: t("analytics.seasonality.s.offers"), fmt: "int" },
          { key: "uo", label: t("analytics.seasonality.s.uo"), fmt: "int", info: "units_out" },
          { key: "newPD", label: t("analytics.seasonality.col.newPD"), fmt: "num", info: "relisting" },
          { key: "relShare", label: t("analytics.seasonality.col.relShare"), fmt: "pct" },
          { key: "remPD", label: t("analytics.seasonality.col.remPD"), fmt: "num" },
          { key: "cutRate", label: t("analytics.col.cutRate"), fmt: "num", info: "price_cut_rate" },
          { key: "lf", label: t("analytics.col.factor"), fmt: "num", info: "leasing_factor" },
          { key: "lead", label: t("analytics.seasonality.col.lead"), fmt: "num", info: "lead_time" },
          { key: "red", label: t("analytics.seasonality.s.red"), fmt: "pct" },
          { key: "strike", label: t("analytics.seasonality.s.strike"), fmt: "pct", info: "strike_discount" },
        ],
      },
      ...(brandRows.length
        ? [
            { kind: "chart" as const, title: t("analytics.seasonality.c.brands", { y0, y1 }), subtitle: t("analytics.seasonality.c.brandsSub"), info: "mix_effect", span: 2 as const, data: brandRows.filter((b) => Math.abs(b.d ?? 0) >= 0.5), x: "brand", series: [{ key: "d", label: t("analytics.seasonality.s.dOffers"), type: "bar" as const, slot: 1 }, { key: "du", label: t("analytics.seasonality.s.dUnits"), type: "bar" as const, slot: 2 }] },
            {
              kind: "table" as const, title: t("analytics.seasonality.t.brands", { y0, y1 }), info: "mix_effect", rows: brandRows, maxHeight: 420,
              columns: [
                { key: "brand", label: t("analytics.col.brand"), fmt: "brand" as const },
                { key: "os0", label: t("analytics.seasonality.col.os", { y: y0 }), fmt: "pct" as const },
                { key: "os1", label: t("analytics.seasonality.col.os", { y: y1 }), fmt: "pct" as const },
                { key: "d", label: t("analytics.seasonality.col.dpp"), fmt: "num" as const },
                { key: "us0", label: t("analytics.seasonality.col.us", { y: y0 }), fmt: "pct" as const },
                { key: "us1", label: t("analytics.seasonality.col.us", { y: y1 }), fmt: "pct" as const },
                { key: "du", label: t("analytics.seasonality.col.dpp"), fmt: "num" as const },
              ],
            },
          ]
        : []),
      {
        kind: "table", title: t("analytics.seasonality.t.promo"), info: "promo_group", rows: startedRows, maxHeight: 420,
        columns: [
          { key: "month", label: t("analytics.seasonality.col.month") },
          { key: "n", label: t("analytics.seasonality.col.started"), fmt: "int" },
          { key: "tags", label: t("analytics.seasonality.col.tags") },
          { key: "active", label: t("analytics.seasonality.col.active"), fmt: "int" },
          { key: "flag", label: t("analytics.col.note") },
        ],
      },
      {
        kind: "table", title: t("analytics.seasonality.t.months"), subtitle: t("analytics.seasonality.t.monthsSub"), info: "data_gaps", span: 2, rows: [...rows].reverse(), maxHeight: 520,
        columns: [
          { key: "month", label: t("analytics.seasonality.col.month") },
          { key: "days", label: t("analytics.seasonality.col.days"), fmt: "int" },
          { key: "offers", label: t("analytics.seasonality.s.offers"), fmt: "int" },
          { key: "uo", label: t("analytics.seasonality.s.uo"), fmt: "int", info: "units_out" },
          { key: "newPD", label: t("analytics.seasonality.col.newPD"), fmt: "num" },
          { key: "remPD", label: t("analytics.seasonality.col.remPD"), fmt: "num" },
          { key: "cutRate", label: t("analytics.col.cutRate"), fmt: "num" },
          { key: "idx", label: t("analytics.seasonality.s.idx"), fmt: "num", info: "like_for_like_index" },
          { key: "mom", label: t("analytics.seasonality.s.mom"), fmt: "spct" },
          { key: "yoy", label: t("analytics.seasonality.s.yoy"), fmt: "spct" },
          { key: "lf", label: t("analytics.col.factor"), fmt: "num" },
          { key: "strike", label: t("analytics.seasonality.s.strike"), fmt: "pct" },
          { key: "s6", label: t("analytics.common.months", { n: 6 }), fmt: "pct" },
          { key: "lead", label: t("analytics.seasonality.col.lead"), fmt: "num" },
          { key: "flag", label: t("analytics.col.note") },
        ],
      },
    ];
    return { takeaways: tk, blocks };
  },
};
