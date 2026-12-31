// (h) Demand proxy, (i) delivery / lead time, (j) offer lifetime.
import { all, get } from "@/lib/db";
import type { Analysis } from "./types";
import { addDays, dataSegments, latestSegment, diffDays, emptyResult, hasData, histogram, latestSnapshot, markGaps, mean, median, pivot, round, weekSql, type Segment } from "./common";

// ---------------------------------------------------------------- (h)
export const demand: Analysis = {
  slug: "demand",
  glossary: ["units_out", "sell_through", "availability", "event_timing", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const maxDay = get<{ d: string }>("SELECT max(day) AS d FROM daily_cmp")!.d;
    const weekly = all<{ week: string; brand: string; uo: number }>(
      `SELECT ${weekSql("day")} AS week, brand, sum(units_out) AS uo FROM daily_cmp WHERE interpolated = 0 GROUP BY week, brand ORDER BY week`,
    );
    const pw = pivot(weekly, "week", "brand", "uo", { top: 7, type: "bar", stack: "b", other: t("analytics.common.other") });
    const dailyTot = all<{ day: string; out: number; inn: number }>(
      `SELECT day, sum(units_out) AS out, sum(units_in) AS inn FROM daily_cmp WHERE interpolated = 0 GROUP BY day ORDER BY day`,
    );
    const models = all<{ brand: string; model: string; units_out: number; avg_avail: number; st: number | null; offers: number }>(
      `WITH m AS (SELECT brand, model, day, sum(units_out) AS uo, sum(availability) AS av, count(*) AS n
                  FROM daily_cmp WHERE day > date(?, '-30 days') AND interpolated = 0 GROUP BY brand, model, day)
       SELECT brand, model, sum(uo) AS units_out, avg(av) AS avg_avail, sum(uo) * 1.0 / nullif(avg(av), 0) AS st, max(n) AS offers
       FROM m GROUP BY brand, model ORDER BY units_out DESC`,
      maxDay,
    ).map((r) => ({ ...r, avg_avail: round(r.avg_avail, 1)!, st: round(r.st, 2) }));
    const brands = all<{ brand: string; units_out: number; avg_avail: number; st: number | null }>(
      `WITH m AS (SELECT brand, day, sum(units_out) AS uo, sum(availability) AS av FROM daily_cmp WHERE day > date(?, '-30 days') AND interpolated = 0 GROUP BY brand, day)
       SELECT brand, sum(uo) AS units_out, avg(av) AS avg_avail, sum(uo) * 1.0 / nullif(avg(av), 0) AS st FROM m GROUP BY brand ORDER BY units_out DESC`,
      maxDay,
    );
    const tot30 = brands.reduce((a, b) => a + b.units_out, 0);
    const brandRows = brands.map((b) => ({ ...b, share: round((b.units_out / (tot30 || 1)) * 100), avg_avail: round(b.avg_avail, 0), st: round(b.st, 2) }));
    const tk: string[] = [];
    if (tot30) {
      tk.push(t("analytics.demand.tk.total", { n: fmt.num(tot30, 0), perDay: fmt.num(tot30 / 30, 0) }));
      const top3 = brandRows.slice(0, 3);
      tk.push(t("analytics.demand.tk.brands", { list: top3.map((b) => `${b.brand} ${fmt.pct(b.share, false)}`).join(", ") }));
      const fast = models.filter((m) => m.avg_avail >= 5 && m.st != null).sort((a, b) => (b.st ?? 0) - (a.st ?? 0))[0];
      if (models[0]) {
        const top = { model: `${models[0].brand} ${models[0].model}`, n: fmt.num(models[0].units_out, 0) };
        tk.push(fast ? t("analytics.demand.tk.modelFast", { ...top, fast: `${fast.brand} ${fast.model}`, st: fmt.num(fast.st, 2) }) : t("analytics.demand.tk.model", top));
      }
    }
    return {
      takeaways: tk,
      blocks: [
        { kind: "note", text: t("analytics.demand.note"), links: [{ href: "/insights?a=timing&m=units", label: t("analytics.demand.timingLink") }] },
        { kind: "chart", title: t("analytics.demand.c.weekly"), subtitle: t("analytics.demand.c.weeklySub"), info: "units_out", span: 2, data: markGaps(pw.data, "week", 7), x: "week", series: pw.series, height: 320 },
        { kind: "chart", title: t("analytics.demand.c.daily"), subtitle: t("analytics.common.gapsSub"), info: "units_out", span: 2, data: markGaps(dailyTot), series: [{ key: "out", label: t("analytics.s.unitsOut"), type: "bar", slot: 1 }, { key: "inn", label: t("analytics.s.unitsIn"), slot: 2 }] },
        {
          kind: "table",
          title: t("analytics.demand.t.models"),
          rows: models.slice(0, 30),
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "model", label: t("analytics.col.model"), fmt: "model" },
            { key: "units_out", label: t("analytics.col.unitsOut"), fmt: "int", info: "units_out" },
            { key: "avg_avail", label: t("analytics.col.avgAvailable"), fmt: "num" },
            { key: "st", label: t("analytics.col.sellThrough"), fmt: "ratio", info: "sell_through" },
            { key: "offers", label: t("analytics.col.offers"), fmt: "int" },
          ],
          maxHeight: 480,
        },
        {
          kind: "table",
          title: t("analytics.demand.t.brands"),
          rows: brandRows,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "units_out", label: t("analytics.col.unitsOut"), fmt: "int", info: "units_out" },
            { key: "share", label: t("analytics.col.share"), fmt: "pct" },
            { key: "avg_avail", label: t("analytics.col.avgAvailable"), fmt: "int" },
            { key: "st", label: t("analytics.col.sellThrough"), fmt: "ratio", info: "sell_through" },
          ],
          maxHeight: 480,
        },
      ],
    };
  },
};

// ---------------------------------------------------------------- (i)
export const delivery: Analysis = {
  slug: "delivery",
  glossary: ["lead_time", "promo_group", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const snap = latestSnapshot();
    const rows = snap
      ? all<{ brand: string; lead: number }>(
          `SELECT c.brand, o.lead_days AS lead FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ? AND o.lead_days IS NOT NULL`,
          snap.id,
        )
      : [];
    const hist = histogram(rows.map((r) => r.lead), [1, 8, 15, 31, 61, 91], (lo, hi) =>
      lo == null ? t("analytics.delivery.now") : hi == null ? t("analytics.common.moreDays", { n: lo - 1 }) : t("analytics.common.rangeDays", { a: lo, b: hi - 1 }),
    );
    const bm = new Map<string, number[]>();
    for (const r of rows) (bm.get(r.brand) ?? bm.set(r.brand, []).get(r.brand)!).push(r.lead);
    const byBrand = [...bm.entries()]
      .map(([brand, xs]) => ({ brand, n: xs.length, median: median(xs), avg: round(mean(xs)), fast: round((xs.filter((x) => x <= 14).length / xs.length) * 100) }))
      .sort((a, b) => a.median - b.median);
    const ot = all(
      `SELECT day, avg(lead_days) AS avg, 100.0 * sum(lead_days <= 14) / count(*) AS fast FROM daily_cmp WHERE lead_days IS NOT NULL GROUP BY day ORDER BY day`,
    ).map((r) => ({ day: r.day, avg: round(r.avg as number), fast: round(r.fast as number) }));
    const topBrands = all<{ brand: string }>(`SELECT brand FROM daily_cmp WHERE day = (SELECT max(day) FROM daily_cmp) GROUP BY brand ORDER BY count(*) DESC LIMIT 6`).map((r) => r.brand);
    const bt = topBrands.length
      ? all<{ day: string; brand: string; v: number }>(
          `SELECT day, brand, avg(lead_days) AS v FROM daily_cmp WHERE lead_days IS NOT NULL AND brand IN (${topBrands.map(() => "?").join(",")}) GROUP BY day, brand ORDER BY day`,
          ...topBrands,
        )
      : [];
    const pb = pivot(bt, "day", "brand", "v", { top: 6, order: topBrands, other: t("analytics.common.other") });
    const tk: string[] = [];
    if (rows.length) {
      const now = rows.filter((r) => r.lead <= 14).length;
      tk.push(t("analytics.delivery.tk.median", { d: fmt.num(median(rows.map((r) => r.lead))), share: fmt.pct((now / rows.length) * 100, false) }));
      if (byBrand.length > 2) tk.push(t("analytics.delivery.tk.brands", { fast: byBrand[0].brand, fd: fmt.num(byBrand[0].median), slow: byBrand[byBrand.length - 1].brand, sd: fmt.num(byBrand[byBrand.length - 1].median) }));
    }
    const seg = latestSegment();
    const otS = seg ? ot.filter((d) => String(d.day) >= seg.start) : ot;
    if (otS.length > 7) tk.push(t("analytics.delivery.tk.trend", { a: fmt.num(otS[0].avg), b: fmt.num(otS[otS.length - 1].avg), d0: fmt.date(otS[0].day), d1: fmt.date(otS[otS.length - 1].day) }));
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.delivery.c.hist"), info: "lead_time", data: hist, x: "bucket", series: [{ key: "n", label: t("analytics.col.offers"), type: "bar" }] },
        { kind: "chart", title: t("analytics.delivery.c.brand"), info: "lead_time", data: byBrand, x: "brand", series: [{ key: "median", label: t("analytics.col.medianDays"), type: "bar", slot: 2 }] },
        { kind: "chart", title: t("analytics.delivery.c.avg"), subtitle: t("analytics.common.gapsSub"), info: "lead_time", data: markGaps(ot), series: [{ key: "avg", label: t("analytics.delivery.s.avg") }] },
        { kind: "chart", title: t("analytics.delivery.c.fast"), subtitle: t("analytics.common.gapsSub"), info: "lead_time", data: markGaps(ot), series: [{ key: "fast", label: t("analytics.delivery.s.fast"), slot: 3 }], format: "pct" },
        { kind: "chart", title: t("analytics.delivery.c.brandTime"), subtitle: t("analytics.common.gapsSub"), info: "lead_time", span: 2, data: markGaps(pb.data), series: pb.series },
        {
          kind: "table",
          title: t("analytics.delivery.t.brand"),
          span: 2,
          rows: byBrand,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "median", label: t("analytics.col.medianDays"), fmt: "num", info: "lead_time" },
            { key: "avg", label: t("analytics.col.avgDays"), fmt: "num" },
            { key: "fast", label: t("analytics.delivery.s.fast"), fmt: "pct" },
          ],
          maxHeight: 400,
        },
      ],
    };
  },
};

// ---------------------------------------------------------------- (j)
export const lifetime: Analysis = {
  slug: "lifetime",
  glossary: ["lifetime", "relisting", "availability", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const segs = dataSegments();
    const segOf = (d: string): Segment | undefined => segs.find((s) => d >= s.start && d <= s.end);
    const cars = all<{ car_id: string; brand: string; first: string; last: string; zero: string | null }>(
      `SELECT d.car_id, max(d.brand) AS brand, min(d.day) AS first, max(d.day) AS last,
              min(CASE WHEN d.availability = 0 THEN d.day END) AS zero
       FROM daily_cmp d GROUP BY d.car_id`,
    );
    type L = { car_id: string; brand: string; first: string; last: string; days: number; leftCens: boolean; removed: boolean; seg: Segment };
    const ls: L[] = [];
    for (const c of cars) {
      const s = segOf(c.first);
      if (!s) continue;
      const lastInSeg = c.last > s.end ? s.end : c.last;
      ls.push({ car_id: c.car_id, brand: c.brand, first: c.first, last: lastInSeg, days: diffDays(c.first, lastInSeg) + 1, leftCens: c.first === s.start, removed: lastInSeg < s.end, seg: s });
    }
    const done = ls.filter((l) => l.removed && !l.leftCens);
    const hist = histogram(done.map((l) => l.days), [2, 4, 8, 15, 31, 61], (lo, hi) => (lo == null ? t("analytics.common.days", { n: 1 }) : hi == null ? t("analytics.common.moreDays", { n: lo - 1 }) : t("analytics.common.rangeDays", { a: lo, b: hi - 1 })));
    const bm = new Map<string, number[]>();
    for (const l of done) (bm.get(l.brand) ?? bm.set(l.brand, []).get(l.brand)!).push(l.days);
    const byBrand = [...bm.entries()].map(([brand, xs]) => ({ brand, n: xs.length, median: median(xs), avg: round(mean(xs)) })).filter((r) => r.n >= 2).sort((a, b) => a.median - b.median);
    // survival of new offers
    const zeroOf = new Map(cars.map((c) => [c.car_id, c.zero]));
    const fresh = ls.filter((l) => !l.leftCens);
    const surv = [1, 3, 7, 14, 30].map((k) => {
      const elig = fresh.filter((l) => addDays(l.first, k) <= l.seg.end);
      const listed = elig.filter((l) => l.last >= addDays(l.first, k));
      const avail = listed.filter((l) => { const z = zeroOf.get(l.car_id); return !z || z > addDays(l.first, k); });
      return { kk: k, k: t("analytics.common.days", { n: k }), eligible: elig.length, listed: round((listed.length / (elig.length || 1)) * 100), available: round((avail.length / (elig.length || 1)) * 100) };
    }).filter((r) => r.eligible > 0);
    const tk: string[] = [];
    if (done.length) {
      tk.push(t("analytics.lifetime.tk.done", { n: fmt.num(done.length, 0), med: fmt.num(median(done.map((l) => l.days))), mean: fmt.num(mean(done.map((l) => l.days))) }));
      const short = done.filter((l) => l.days <= 3).length;
      tk.push(t("analytics.lifetime.tk.short", { share: fmt.pct((short / done.length) * 100, false) }));
    }
    const s7 = surv.find((s) => s.kk === 7);
    if (s7)
      tk.push(
        s7.listed === s7.available
          ? t("analytics.lifetime.tk.s7same", { share: fmt.pct(s7.listed, false), n: fmt.num(s7.eligible, 0) })
          : t("analytics.lifetime.tk.s7", { share: fmt.pct(s7.listed, false), n: fmt.num(s7.eligible, 0), avail: fmt.pct(s7.available, false) }),
      );
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.lifetime.c.hist"), info: "lifetime", data: hist, x: "bucket", series: [{ key: "n", label: t("analytics.col.offers"), type: "bar" }] },
        { kind: "chart", title: t("analytics.lifetime.c.surv"), info: "lifetime", data: surv, x: "k", series: [{ key: "listed", label: t("analytics.col.stillListed"), type: "bar", slot: 2 }, { key: "available", label: t("analytics.col.stillBookable"), type: "bar", slot: 3 }], format: "pct", yDomain: [0, 100] },
        { kind: "chart", title: t("analytics.lifetime.c.brand"), info: "lifetime", span: 2, data: byBrand, x: "brand", series: [{ key: "median", label: t("analytics.col.medianDays"), type: "bar", slot: 4 }] },
        {
          kind: "table",
          title: t("analytics.lifetime.t.surv"),
          info: "lifetime",
          rows: surv,
          columns: [
            { key: "k", label: t("analytics.col.after") },
            { key: "eligible", label: t("analytics.col.observable"), fmt: "int" },
            { key: "listed", label: t("analytics.col.stillListed"), fmt: "pct" },
            { key: "available", label: t("analytics.col.stillBookable"), fmt: "pct" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.lifetime.t.brand"),
          rows: byBrand,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "n", label: t("analytics.col.removedOffers"), fmt: "int" },
            { key: "median", label: t("analytics.col.medianDays"), fmt: "num", info: "lifetime" },
            { key: "avg", label: t("analytics.col.avgDays"), fmt: "num" },
          ],
          maxHeight: 400,
        },
        {
          kind: "table",
          title: t("analytics.lifetime.t.recent"),
          span: 2,
          rows: [...done].sort((a, b) => (b.last < a.last ? -1 : 1)).slice(0, 30).map(({ seg: _s, leftCens: _l, removed: _r, ...r }) => r),
          columns: [
            { key: "car_id", label: t("analytics.col.offer"), fmt: "car" },
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "first", label: t("analytics.col.firstDay"), fmt: "date" },
            { key: "last", label: t("analytics.col.lastDay"), fmt: "date" },
            { key: "days", label: t("analytics.col.daysListed"), fmt: "int", info: "lifetime" },
          ],
          maxHeight: 400,
        },
      ],
    };
  },
};
