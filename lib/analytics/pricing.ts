// (c) Leasing factor, (d) B2B vs B2C, (e) term pricing, (f) mileage packages.
import { all } from "@/lib/db";
import type { Analysis } from "./types";
import { emptyResult, hasData, latestSegment, latestSnapshot, markGaps, mean, median, round, histogram } from "./common";

const VAT = 1.19;

function groupStats<T>(rows: T[], key: (r: T) => string, val: (r: T) => number | null) {
  const m = new Map<string, number[]>();
  for (const r of rows) {
    const v = val(r);
    if (v == null || !Number.isFinite(v)) continue;
    const k = key(r) ?? "–";
    (m.get(k) ?? m.set(k, []).get(k)!).push(v);
  }
  return [...m.entries()].map(([k, xs]) => ({ key: k, n: xs.length, avg: round(mean(xs), 2), median: round(median(xs), 2), min: round(Math.min(...xs), 2), max: round(Math.max(...xs), 2) }));
}

// ---------------------------------------------------------------- (c)
export const leasing: Analysis = {
  slug: "leasing-factor",
  glossary: ["leasing_factor", "term_price", "ab_price", "mix_effect", "data_gaps"],
  options: [{ param: "p", label: "analytics.opt.priceBasis", values: [["b2c_12", "analytics.opt.b2c12"], ["min_b2c", "analytics.opt.minB2c"]] }],
  run(p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const col = p.p === "min_b2c" ? "min_b2c" : "b2c_12";
    const snap = latestSnapshot();
    const rows = snap
      ? all<{ car_id: string; brand: string; model: string; fuel: string; cartype: string; price: number; msrp: number; lf: number }>(
          `SELECT o.car_id, c.brand, c.model, c.fuel, c.cartype, o.${col} AS price, o.msrp, o.${col} / o.msrp * 100 AS lf
           FROM obs o JOIN cars c ON c.car_id = o.car_id
           WHERE o.snapshot_id = ? AND o.${col} > 0 AND o.msrp > 1000`,
          snap.id,
        )
      : [];
    const byBrand = groupStats(rows, (r) => r.brand, (r) => r.lf).filter((r) => r.n >= 2).sort((a, b) => (a.median ?? 0) - (b.median ?? 0));
    const byFuel = groupStats(rows, (r) => r.fuel, (r) => r.lf).sort((a, b) => (a.median ?? 0) - (b.median ?? 0));
    const byType = groupStats(rows, (r) => r.cartype, (r) => r.lf).sort((a, b) => (a.median ?? 0) - (b.median ?? 0));
    const overTime = all<{ day: string; fuel: string; lf: number; n: number }>(
      `SELECT day, coalesce(fuel,'–') AS fuel, avg(${col} / msrp * 100) AS lf, count(*) AS n
       FROM daily_cmp WHERE ${col} > 0 AND msrp > 1000 GROUP BY day, fuel ORDER BY day`,
    );
    const total = all<{ day: string; lf: number }>(
      `SELECT day, avg(${col} / msrp * 100) AS lf FROM daily_cmp WHERE ${col} > 0 AND msrp > 1000 GROUP BY day ORDER BY day`,
    );
    // per-day avg per fuel (not summed) -> build manually
    const fuels = [...new Set(overTime.map((r) => r.fuel))];
    const byDay = new Map<string, Record<string, unknown>>();
    for (const r of total) byDay.set(r.day, { day: r.day, all: round(r.lf, 3) });
    for (const r of overTime) {
      const o = byDay.get(r.day)!;
      o["f_" + fuels.indexOf(r.fuel)] = round(r.lf, 3);
    }
    const ts = [...byDay.values()];
    const sorted = [...rows].sort((a, b) => a.lf - b.lf);
    const offerCols = [
      { key: "car_id", label: t("analytics.col.offer"), fmt: "car" as const },
      { key: "brand", label: t("analytics.col.brand"), fmt: "brand" as const },
      { key: "fuel", label: t("analytics.col.fuel") },
      { key: "price", label: t(col === "b2c_12" ? "analytics.col.rate12" : "analytics.col.abPrice"), fmt: "eur" as const, info: col === "b2c_12" ? "term_price" : "ab_price" },
      { key: "msrp", label: t("analytics.col.msrp"), fmt: "eur" as const },
      { key: "lf", label: t("analytics.col.factor"), fmt: "num" as const, info: "leasing_factor" },
    ];
    const roundLf = (r: (typeof rows)[number]) => ({ ...r, lf: round(r.lf, 2) });
    const tk: string[] = [];
    const allMed = median(rows.map((r) => r.lf));
    if (rows.length) tk.push(t("analytics.leasing-factor.tk.median", { f: fmt.num(allMed, 2), col, eur: fmt.eur(40000), rate: fmt.eur(allMed * 400) }));
    const fE = byFuel.find((f) => f.key === "Elektro"), fD = byFuel.find((f) => f.key === "Diesel"), fB = byFuel.find((f) => f.key === "Benzin");
    const ref = fD ?? fB;
    if (fE && ref && fE.median && ref.median) {
      const d = ((fE.median - ref.median) / ref.median) * 100;
      tk.push(t(d < 0 ? "analytics.leasing-factor.tk.evCheaper" : "analytics.leasing-factor.tk.evDearer", { pct: fmt.pct(Math.abs(d), false), ref: ref.key, fe: fmt.num(fE.median, 2), fr: fmt.num(ref.median, 2) }));
    }
    if (byBrand.length > 2) {
      const lo = byBrand[0], hi = byBrand[byBrand.length - 1];
      tk.push(t("analytics.leasing-factor.tk.brands", { lo: lo.key, lv: fmt.num(lo.median, 2), hi: hi.key, hv: fmt.num(hi.median, 2) }));
    }
    const seg = latestSegment();
    const segT = seg ? total.filter((d) => d.day >= seg.start) : total;
    if (segT.length > 7) {
      const a = segT[0].lf, b = segT[segT.length - 1].lf;
      tk.push(t("analytics.leasing-factor.tk.trend", { a: fmt.num(a, 2), b: fmt.num(b, 2), pct: fmt.pct(((b - a) / a) * 100), d0: fmt.date(segT[0].day), d1: fmt.date(segT[segT.length - 1].day) }));
    }
    const statCols = (label: string) => [
      { key: "key", label },
      { key: "n", label: t("analytics.col.offers"), fmt: "int" as const },
      { key: "median", label: t("analytics.col.median"), fmt: "num" as const, info: "leasing_factor" },
      { key: "avg", label: t("analytics.col.avg"), fmt: "num" as const },
      { key: "min", label: t("analytics.col.min"), fmt: "num" as const },
      { key: "max", label: t("analytics.col.max"), fmt: "num" as const },
    ];
    const med = t("analytics.s.medianFactor");
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.leasing-factor.c.brand"), subtitle: t("analytics.common.snapshot", { ts: fmt.date(snap?.ts) }), info: "leasing_factor", data: byBrand, x: "key", series: [{ key: "median", label: med, type: "bar" }], span: 2, height: 300 },
        { kind: "chart", title: t("analytics.leasing-factor.c.fuel"), info: "leasing_factor", data: byFuel, x: "key", series: [{ key: "median", label: med, type: "bar", slot: 2 }] },
        { kind: "chart", title: t("analytics.leasing-factor.c.type"), info: "leasing_factor", data: byType, x: "key", series: [{ key: "median", label: med, type: "bar", slot: 3 }] },
        {
          kind: "chart",
          title: t("analytics.leasing-factor.c.time"),
          subtitle: t("analytics.common.gapsSub"),
          info: "data_gaps",
          span: 2,
          data: markGaps(ts),
          series: [{ key: "all", label: t("analytics.s.allOffers"), slot: 1 }, ...fuels.slice(0, 7).map((f, i) => ({ key: "f_" + i, label: f, slot: i + 2 }))],
        },
        { kind: "table", title: t("analytics.leasing-factor.t.cheap"), info: "leasing_factor", rows: sorted.slice(0, 20).map(roundLf), columns: offerCols, maxHeight: 420 },
        { kind: "table", title: t("analytics.leasing-factor.t.dear"), info: "leasing_factor", rows: sorted.slice(-20).reverse().map(roundLf), columns: offerCols, maxHeight: 420 },
        { kind: "table", title: t("analytics.common.byBrand"), rows: byBrand, columns: statCols(t("analytics.col.brand")), maxHeight: 420 },
        { kind: "table", title: t("analytics.leasing-factor.t.segment"), rows: [...byFuel, ...byType], columns: statCols(t("analytics.col.segment")), maxHeight: 420 },
      ],
    };
  },
};

// ---------------------------------------------------------------- (d)
export const b2b: Analysis = {
  slug: "b2b-vs-b2c",
  glossary: ["gross_net", "term_price", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const snap = latestSnapshot();
    const terms = [6, 12, 18, 24];
    const rows = snap
      ? all<Record<string, number | string | null>>(
          `SELECT o.car_id, c.brand, c.fuel, ${terms.map((tm) => `o.b2c_${tm}, o.b2b_${tm}`).join(", ")}
           FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ?`,
          snap.id,
        )
      : [];
    const ratios: { car_id: string; brand: string; term: number; ratio: number; disc: number }[] = [];
    for (const r of rows)
      for (const tm of terms) {
        const c = Number(r[`b2c_${tm}`]), b = Number(r[`b2b_${tm}`]);
        if (c > 0 && b > 0) ratios.push({ car_id: String(r.car_id), brand: String(r.brand), term: tm, ratio: c / b, disc: (1 - (b * VAT) / c) * 100 });
      }
    const byTerm = terms
      .map((tm) => {
        const xs = ratios.filter((r) => r.term === tm);
        return { term: t("analytics.common.months", { n: tm }), n: xs.length, median: round(median(xs.map((x) => x.ratio)), 4), avg: round(mean(xs.map((x) => x.ratio)), 4), disc: round(mean(xs.map((x) => x.disc)), 2), exact: round((xs.filter((x) => Math.abs(x.ratio - VAT) < 0.005).length / (xs.length || 1)) * 100, 1) };
      })
      .filter((x) => x.n);
    const hist = histogram(
      ratios.map((r) => r.ratio),
      [1.15, 1.17, 1.18, 1.185, 1.195, 1.2, 1.21, 1.23, 1.25],
      (lo, hi) => (lo == null ? `< ${fmt.num(hi, 3)}` : hi == null ? `≥ ${fmt.num(lo, 3)}` : `${fmt.num(lo, 3)}–${fmt.num(hi, 3)}`),
    );
    const byBrand = groupStats(ratios, (r) => r.brand, (r) => r.disc).sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0));
    const overTime = all(
      `SELECT day, avg(b2c_12 / b2b_12) AS r12, avg(b2c_24 / b2b_24) AS r24, avg(b2c_6 / b2b_6) AS r6
       FROM daily_cmp WHERE b2b_12 > 0 OR b2b_24 > 0 OR b2b_6 > 0 GROUP BY day ORDER BY day`,
    ).map((r) => ({ day: r.day, r6: round(r.r6 as number, 4), r12: round(r.r12 as number, 4), r24: round(r.r24 as number, 4) }));
    const tk: string[] = [];
    if (ratios.length) {
      const med = median(ratios.map((r) => r.ratio));
      const exact = (ratios.filter((x) => Math.abs(x.ratio - VAT) < 0.005).length / ratios.length) * 100;
      const md = mean(ratios.map((r) => r.disc));
      tk.push(
        Math.abs(med - VAT) < 0.003
          ? t("analytics.b2b-vs-b2c.tk.vat", { r: fmt.num(med, 3), exact: fmt.pct(exact, false), tol: fmt.num(0.005, 3) })
          : t(md > 0 ? "analytics.b2b-vs-b2c.tk.discount" : "analytics.b2b-vs-b2c.tk.premium", { r: fmt.num(med, 3), vat: fmt.num(VAT, 2), pct: fmt.pct(Math.abs(md), false) }),
      );
      const outl = ratios.filter((x) => Math.abs(x.disc) > 1);
      tk.push(
        outl.length
          ? t("analytics.b2b-vs-b2c.tk.outliers", { n: outl.length, total: fmt.num(ratios.length, 0), share: fmt.pct((outl.length / ratios.length) * 100, false), brand: byBrand[0]?.key ?? "–" })
          : t("analytics.b2b-vs-b2c.tk.noOutliers", { total: fmt.num(ratios.length, 0) }),
      );
    }
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.b2b-vs-b2c.c.hist"), subtitle: t("analytics.b2b-vs-b2c.c.histSub"), info: "gross_net", data: hist, x: "bucket", series: [{ key: "n", label: t("analytics.s.offerTerms"), type: "bar" }] },
        { kind: "chart", title: t("analytics.b2b-vs-b2c.c.brand"), info: "gross_net", data: byBrand, x: "key", series: [{ key: "avg", label: t("analytics.s.discountPct"), type: "bar", slot: 2 }], format: "pct" },
        { kind: "chart", title: t("analytics.b2b-vs-b2c.c.time"), subtitle: t("analytics.common.gapsSub"), info: "gross_net", span: 2, data: markGaps(overTime), series: [{ key: "r6", label: t("analytics.common.months", { n: 6 }) }, { key: "r12", label: t("analytics.common.months", { n: 12 }), slot: 2 }, { key: "r24", label: t("analytics.common.months", { n: 24 }), slot: 3 }] },
        {
          kind: "table",
          title: t("analytics.b2b-vs-b2c.t.term"),
          rows: byTerm,
          columns: [
            { key: "term", label: t("analytics.col.term") },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "median", label: t("analytics.col.medianRatio"), fmt: "ratio", info: "gross_net" },
            { key: "avg", label: t("analytics.col.avgRatio"), fmt: "ratio" },
            { key: "disc", label: t("analytics.col.impliedDiscount"), fmt: "pct" },
            { key: "exact", label: t("analytics.col.exactVat", { tol: fmt.num(0.005, 3) }), fmt: "pct" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.b2b-vs-b2c.t.brand"),
          rows: byBrand,
          columns: [
            { key: "key", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "n", label: t("analytics.s.offerTerms"), fmt: "int" },
            { key: "avg", label: t("analytics.col.avg"), fmt: "pct" },
            { key: "min", label: t("analytics.col.min"), fmt: "pct" },
            { key: "max", label: t("analytics.col.max"), fmt: "pct" },
          ],
          maxHeight: 400,
        },
        {
          kind: "table",
          title: t("analytics.b2b-vs-b2c.t.dev"),
          span: 2,
          rows: [...ratios].sort((a, b) => Math.abs(b.disc) - Math.abs(a.disc)).slice(0, 20).map((r) => ({ ...r, ratio: round(r.ratio, 4), disc: round(r.disc, 2), term: t("analytics.common.months", { n: r.term }) })),
          columns: [
            { key: "car_id", label: t("analytics.col.offer"), fmt: "car" },
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "term", label: t("analytics.col.term") },
            { key: "ratio", label: t("analytics.col.ratio"), fmt: "ratio", info: "gross_net" },
            { key: "disc", label: t("analytics.col.extraDiscount"), fmt: "pct" },
          ],
        },
      ],
    };
  },
};

// ---------------------------------------------------------------- (e)
export const terms: Analysis = {
  slug: "terms",
  glossary: ["term_premium", "term_price", "ab_price", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const snap = latestSnapshot();
    const rows = snap
      ? all<{ car_id: string; brand: string; terms: string | null; b2c_6: number | null; b2c_12: number | null; b2c_18: number | null; b2c_24: number | null }>(
          `SELECT o.car_id, c.brand, o.terms, o.b2c_6, o.b2c_12, o.b2c_18, o.b2c_24 FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ?`,
          snap.id,
        )
      : [];
    const termCount = new Map<string, number>();
    for (const r of rows) for (const tm of (r.terms ?? "").split(",").filter(Boolean)) termCount.set(tm, (termCount.get(tm) ?? 0) + 1);
    const M = (n: number | string) => t("analytics.common.months", { n });
    const termRows = [...termCount.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(([tm, n]) => ({ tm: Number(tm), term: M(tm), n, share: round((n / (rows.length || 1)) * 100) }));
    const prem = (a: keyof (typeof rows)[number]) => rows.filter((r) => Number(r[a]) > 0 && Number(r.b2c_12) > 0).map((r) => ({ brand: r.brand, v: (Number(r[a]) / Number(r.b2c_12) - 1) * 100 }));
    const p6 = prem("b2c_6"), p18 = prem("b2c_18"), p24 = prem("b2c_24");
    const premRows = [
      { pair: t("analytics.terms.vs12", { n: 6 }), n: p6.length, avg: round(mean(p6.map((x) => x.v))), median: round(median(p6.map((x) => x.v))) },
      { pair: t("analytics.terms.vs12", { n: 18 }), n: p18.length, avg: round(mean(p18.map((x) => x.v))), median: round(median(p18.map((x) => x.v))) },
      { pair: t("analytics.terms.vs12", { n: 24 }), n: p24.length, avg: round(mean(p24.map((x) => x.v))), median: round(median(p24.map((x) => x.v))) },
    ];
    const brands = [...new Set(rows.map((r) => r.brand))];
    const byBrand = brands
      .map((b) => {
        const x6 = p6.filter((x) => x.brand === b).map((x) => x.v), x24 = p24.filter((x) => x.brand === b).map((x) => x.v);
        return { brand: b, n6: x6.length, p6: round(median(x6)), n24: x24.length, p24: round(median(x24)) };
      })
      .filter((r) => r.n6 + r.n24 > 0)
      .sort((a, b) => (b.p6 ?? -99) - (a.p6 ?? -99));
    const ot = all(
      `SELECT day, count(*) AS n,
         100.0 * sum(b2c_6 > 0) / count(*) AS s6, 100.0 * sum(b2c_12 > 0) / count(*) AS s12,
         100.0 * sum(b2c_18 > 0) / count(*) AS s18, 100.0 * sum(b2c_24 > 0) / count(*) AS s24,
         avg(CASE WHEN b2c_6 > 0 AND b2c_12 > 0 THEN (b2c_6 / b2c_12 - 1) * 100 END) AS p6,
         avg(CASE WHEN b2c_24 > 0 AND b2c_12 > 0 THEN (b2c_24 / b2c_12 - 1) * 100 END) AS p24
       FROM daily_cmp GROUP BY day ORDER BY day`,
    ).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "day" ? v : round(v as number)])));
    const tk: string[] = [];
    if (p6.length) tk.push(t("analytics.terms.tk.p6", { pct: fmt.pct(mean(p6.map((x) => x.v)), false), n: p6.length }));
    if (p24.length) tk.push(t("analytics.terms.tk.p24", { pct: fmt.pct(mean(p24.map((x) => x.v))) }));
    const top = [...termRows].sort((a, b) => b.n - a.n)[0];
    if (top) tk.push(t("analytics.terms.tk.top", { term: top.term, share: fmt.pct(top.share, false), s6: fmt.pct(termRows.find((x) => x.tm === 6)?.share ?? 0, false) }));
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.terms.c.share"), info: "term_price", data: termRows, x: "term", series: [{ key: "share", label: t("analytics.s.pctOffers"), type: "bar" }], format: "pct" },
        { kind: "chart", title: t("analytics.terms.c.brand"), info: "term_premium", data: byBrand, x: "brand", series: [{ key: "p6", label: M(6), type: "bar", slot: 2 }, { key: "p24", label: M(24), type: "bar", slot: 3 }], format: "pct" },
        { kind: "chart", title: t("analytics.terms.c.shareTime"), subtitle: t("analytics.common.gapsSub"), info: "term_price", data: markGaps(ot), series: [{ key: "s6", label: M(6) }, { key: "s12", label: M(12), slot: 2 }, { key: "s18", label: M(18), slot: 4 }, { key: "s24", label: M(24), slot: 3 }], format: "pct" },
        { kind: "chart", title: t("analytics.terms.c.premTime"), subtitle: t("analytics.common.gapsSub"), info: "term_premium", data: markGaps(ot), series: [{ key: "p6", label: t("analytics.terms.vs12", { n: 6 }), slot: 2 }, { key: "p24", label: t("analytics.terms.vs12", { n: 24 }), slot: 3 }], format: "pct" },
        {
          kind: "table",
          title: t("analytics.terms.t.prem"),
          info: "term_premium",
          rows: premRows,
          columns: [
            { key: "pair", label: t("analytics.col.pair") },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "avg", label: t("analytics.col.avg"), fmt: "spct" },
            { key: "median", label: t("analytics.col.median"), fmt: "spct" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.terms.t.offered"),
          rows: termRows,
          columns: [
            { key: "term", label: t("analytics.col.term") },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "share", label: t("analytics.col.share"), fmt: "pct" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.common.byBrand"),
          span: 2,
          rows: byBrand,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "n6", label: t("analytics.terms.col.withTerm", { n: 6 }), fmt: "int" },
            { key: "p6", label: t("analytics.terms.col.prem6"), fmt: "spct", info: "term_premium" },
            { key: "n24", label: t("analytics.terms.col.withTerm", { n: 24 }), fmt: "int" },
            { key: "p24", label: t("analytics.terms.col.prem24"), fmt: "spct", info: "term_premium" },
          ],
          maxHeight: 400,
        },
      ],
    };
  },
};

// ---------------------------------------------------------------- (f)
const PKGS = [1000, 1500, 2000, 2500, 3000, 4000, 5000];
export const mileage: Analysis = {
  slug: "mileage",
  glossary: ["km_package", "strike_discount"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const snap = latestSnapshot();
    const rows = snap
      ? all<{ car_id: string; brand: string; cartype: string; fuel: string; km_json: string | null; extra_km_price: number | null; b2c_12: number | null }>(
          `SELECT o.car_id, c.brand, c.cartype, c.fuel, o.km_json, o.extra_km_price, o.b2c_12 FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ?`,
          snap.id,
        )
      : [];
    type P = { car_id: string; brand: string; cartype: string; base: number; kmPrice: number | null; pk: Record<number, number>; old: Record<number, number> };
    const parsed: P[] = [];
    for (const r of rows) {
      let j: Record<string, number> = {};
      try { j = r.km_json ? JSON.parse(r.km_json) : {}; } catch { /* ignore */ }
      const pk: Record<number, number> = {}, old: Record<number, number> = {};
      let base = 500;
      for (const [k, v] of Object.entries(j)) {
        const m = /^extra_(\d+)(_old)?$/.exec(k);
        if (!m || v == null) continue;
        const n = Number(m[1]);
        if (m[2]) old[n] = Number(v);
        else pk[n] = Number(v);
      }
      const zero = Object.entries(pk).filter(([, v]) => v === 0).map(([k]) => Number(k));
      if (zero.length) base = Math.max(...zero);
      parsed.push({ car_id: r.car_id, brand: r.brand, cartype: r.cartype, base, kmPrice: r.extra_km_price, pk, old });
    }
    const per1000 = (p: P, n: number) => (p.pk[n] != null && n > p.base ? (p.pk[n] / (n - p.base)) * 1000 : null);
    const pkgRows = PKGS.map((n) => {
      const xs = parsed.map((p) => per1000(p, n)).filter((v): v is number => v != null);
      const sur = parsed.map((p) => p.pk[n]).filter((v) => v != null);
      return { pkg: `${fmt.num(n, 0)} km`, n: xs.length, surcharge: round(mean(sur), 0), per1000: round(mean(xs), 1), medPer1000: round(median(xs), 1) };
    }).filter((r) => r.n);
    const overage = parsed.map((p) => p.kmPrice).filter((v): v is number => v != null && v > 0);
    const agg = (key: (p: P) => string) => {
      const m = new Map<string, P[]>();
      for (const p of parsed) (m.get(key(p) ?? "–") ?? m.set(key(p) ?? "–", []).get(key(p) ?? "–")!).push(p);
      return [...m.entries()].map(([k, ps]) => ({
        key: k,
        n: ps.length,
        kmPrice: round(mean(ps.map((p) => p.kmPrice ?? NaN).filter(Number.isFinite)), 3),
        x1000: round(mean(ps.map((p) => p.pk[1000]).filter((v) => v != null)), 0),
        x2000: round(mean(ps.map((p) => p.pk[2000]).filter((v) => v != null)), 0),
        x3000: round(mean(ps.map((p) => p.pk[3000]).filter((v) => v != null)), 0),
        x5000: round(mean(ps.map((p) => p.pk[5000]).filter((v) => v != null)), 0),
        per1000_2000: round(mean(ps.map((p) => per1000(p, 2000)).filter((v): v is number => v != null)), 1),
      })).sort((a, b) => (a.per1000_2000 ?? 0) - (b.per1000_2000 ?? 0));
    };
    const byBrand = agg((p) => p.brand), byType = agg((p) => p.cartype);
    const discounted = parsed.filter((p) => Object.keys(p.old).length).length;
    const tk: string[] = [];
    const baseMode = median(parsed.map((p) => p.base));
    if (parsed.length) tk.push(t("analytics.mileage.tk.base", { km: fmt.num(baseMode, 0), share: fmt.pct((parsed.filter((p) => p.base === baseMode).length / parsed.length) * 100, false) }));
    if (pkgRows.length >= 2 && overage.length) {
      const f = pkgRows[0], l = pkgRows[pkgRows.length - 1];
      const cheaper = (l.per1000 ?? 0) < (f.per1000 ?? 0);
      tk.push(t(cheaper ? "analytics.mileage.tk.cheaper" : "analytics.mileage.tk.dearer", { a: fmt.eur(f.per1000, 2), pa: f.pkg, b: fmt.eur(l.per1000, 2), pb: l.pkg }));
      tk.push(t("analytics.mileage.tk.overage", { per1000: fmt.eur(mean(overage) * 1000), perKm: fmt.eur(mean(overage), 2), x: fmt.num((mean(overage) * 1000) / (l.per1000 || 1)) }));
    }
    if (discounted) tk.push(t("analytics.mileage.tk.discounted", { n: discounted, share: fmt.pct((discounted / parsed.length) * 100, false) }));
    const segCols = (label: string, brand: boolean) => [
      { key: "key", label, fmt: brand ? ("brand" as const) : undefined },
      { key: "n", label: t("analytics.col.offers"), fmt: "int" as const },
      { key: "kmPrice", label: t("analytics.mileage.col.overage"), fmt: "eur2" as const, info: "km_package" },
      { key: "x1000", label: t("analytics.mileage.col.pkg", { km: fmt.num(1000, 0) }), fmt: "eur" as const },
      { key: "x2000", label: t("analytics.mileage.col.pkg", { km: fmt.num(2000, 0) }), fmt: "eur" as const },
      { key: "x3000", label: t("analytics.mileage.col.pkg", { km: fmt.num(3000, 0) }), fmt: "eur" as const },
      { key: "x5000", label: t("analytics.mileage.col.pkg", { km: fmt.num(5000, 0) }), fmt: "eur" as const },
      { key: "per1000_2000", label: t("analytics.mileage.col.per1000_2000"), fmt: "eur2" as const, info: "km_package" },
    ];
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.mileage.c.per1000"), subtitle: t("analytics.mileage.c.per1000Sub"), info: "km_package", data: pkgRows, x: "pkg", series: [{ key: "per1000", label: t("analytics.mileage.s.per1000"), type: "bar" }], format: "eur" },
        { kind: "chart", title: t("analytics.mileage.c.surcharge"), info: "km_package", data: pkgRows, x: "pkg", series: [{ key: "surcharge", label: t("analytics.mileage.s.surcharge"), type: "bar", slot: 2 }], format: "eur" },
        { kind: "chart", title: t("analytics.mileage.c.brand"), info: "km_package", span: 2, data: byBrand, x: "key", series: [{ key: "per1000_2000", label: t("analytics.mileage.s.per1000"), type: "bar", slot: 3 }], format: "eur" },
        { kind: "table", title: t("analytics.common.byBrand"), span: 2, rows: byBrand, columns: segCols(t("analytics.col.brand"), true), maxHeight: 420 },
        { kind: "table", title: t("analytics.common.byBodyType"), span: 2, rows: byType, columns: segCols(t("analytics.col.bodyType"), false) },
        {
          kind: "table",
          title: t("analytics.mileage.t.packages"),
          info: "km_package",
          rows: pkgRows,
          columns: [
            { key: "pkg", label: t("analytics.mileage.col.package") },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "surcharge", label: t("analytics.mileage.col.surcharge"), fmt: "eur" },
            { key: "per1000", label: t("analytics.mileage.col.avgPer1000"), fmt: "eur2" },
            { key: "medPer1000", label: t("analytics.mileage.col.medPer1000"), fmt: "eur2" },
          ],
        },
      ],
    };
  },
};
