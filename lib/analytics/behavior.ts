// (k) Pricing behaviour: frequency, direction, timing and drivers of price changes.
import { all, get } from "@/lib/db";
import type { Analysis } from "./types";
import { emptyResult, hasData, markGaps, round, weekSql } from "./common";
import { BUCKETS, computeTiming, hourWindow, sentence, summarize } from "./timing";

/** Which events.field to use for price changes (prefer min_b2c, else most frequent). */
export function priceField(): string | null {
  const r = all<{ field: string; n: number }>("SELECT field, count(*) AS n FROM events WHERE type = 'price_change' GROUP BY field ORDER BY n DESC");
  if (!r.length) return null;
  return r.find((x) => x.field === "min_b2c")?.field ?? r[0].field;
}

const AV_BUCKET = `CASE WHEN av IS NULL THEN '?' WHEN av = 0 THEN '0' WHEN av = 1 THEN '1' WHEN av <= 3 THEN '2–3' WHEN av <= 9 THEN '4–9' WHEN av <= 29 THEN '10–29' ELSE '≥ 30' END`;
const AV_ORDER = ["0", "1", "2–3", "4–9", "10–29", "≥ 30", "?"];
const AGE_BUCKET = `CASE WHEN age <= 7 THEN '0–7 d' WHEN age <= 14 THEN '8–14 d' WHEN age <= 30 THEN '15–30 d' WHEN age <= 60 THEN '31–60 d' ELSE '> 60 d' END`;
const AGE_ORDER = ["0–7 d", "8–14 d", "15–30 d", "31–60 d", "> 60 d"];

export const behavior: Analysis = {
  slug: "pricing-behavior",
  glossary: ["price_cut_rate", "event_timing", "ab_price", "availability", "data_gaps"],
  run(_p, ctx) {
    const { t, fmt } = ctx;
    if (!hasData()) return emptyResult(t);
    const f = priceField();
    if (!f) return emptyResult(t, "analytics.pricing-behavior.empty");
    const weekly = all<{ week: string; up: number; down: number; avgUp: number | null; avgDown: number | null }>(
      `SELECT ${weekSql("day")} AS week, sum(pct > 0) AS up, sum(pct < 0) AS down,
              avg(CASE WHEN pct > 0 THEN pct END) AS avgUp, avg(CASE WHEN pct < 0 THEN pct END) AS avgDown
       FROM events WHERE type = 'price_change' AND field = ? GROUP BY week ORDER BY week`,
      f,
    ).map((r) => ({ ...r, downNeg: -r.down, avgUp: round(r.avgUp), avgDown: round(r.avgDown) }));
    // timing: rates per observed hour (only changes whose previous snapshot is ≤ 2 h earlier), see ./timing
    const tm = computeTiming();
    const sc = summarize(tm, "cuts"), su = summarize(tm, "ups");
    const dows = t("analytics.timing.dow").split(",");
    const rr = (x: number | null) => (x == null ? null : round(x, 3));
    const dow = sc.byDow.map((x, d) => ({ dow: dows[d], down: rr(x.rate), up: rr(su.byDow[d].rate) }));
    const hour = sc.byHour.map((x, h) => ({ h: String(h).padStart(2, "0"), down: rr(x.rate), up: rr(su.byHour[h].rate) }));
    const base = `WITH fs AS (SELECT car_id, min(day) AS fd FROM daily_cmp GROUP BY car_id),
      x AS (SELECT d.day, d.car_id, d.availability AS av, julianday(d.day) - julianday(fs.fd) AS age FROM daily_cmp d JOIN fs ON fs.car_id = d.car_id WHERE d.interpolated = 0),
      e AS (SELECT day, car_id, sum(pct < 0) AS cuts, sum(pct > 0) AS ups, avg(CASE WHEN pct < 0 THEN pct END) AS cutPct FROM events WHERE type = 'price_change' AND field = ? GROUP BY day, car_id)`;
    const bucketQ = (expr: string, order: string[]) =>
      all<{ b: string; od: number; cuts: number; ups: number; cutPct: number | null }>(
        `${base} SELECT ${expr} AS b, count(*) AS od, sum(coalesce(e.cuts, 0)) AS cuts, sum(coalesce(e.ups, 0)) AS ups, avg(e.cutPct) AS cutPct
         FROM x LEFT JOIN e ON e.day = x.day AND e.car_id = x.car_id GROUP BY b`,
        f,
      )
        .map((r) => ({ bucket: r.b, offerDays: r.od, cuts: r.cuts, ups: r.ups, cutRate: round((r.cuts / r.od) * 1000, 2), upRate: round((r.ups / r.od) * 1000, 2), cutPct: round(r.cutPct) }))
        .sort((a, b) => order.indexOf(a.bucket) - order.indexOf(b.bucket));
    const byStock = bucketQ(AV_BUCKET, AV_ORDER).filter((r) => r.bucket !== "?");
    const byAge = bucketQ(AGE_BUCKET, AGE_ORDER);
    const maxDay = get<{ d: string }>("SELECT max(day) AS d FROM daily_cmp")!.d;
    const byBrand = all(
      `SELECT brand, sum(pct < 0) AS down, sum(pct > 0) AS up, avg(CASE WHEN pct < 0 THEN pct END) AS avgDown, avg(CASE WHEN pct > 0 THEN pct END) AS avgUp
       FROM events WHERE type = 'price_change' AND field = ? AND day > date(?, '-30 days') GROUP BY brand ORDER BY down + up DESC`,
      f,
      maxDay,
    ).map((r) => ({ ...r, avgDown: round(r.avgDown as number), avgUp: round(r.avgUp as number) }));
    const recent = all(
      `SELECT ts, car_id, brand, old_value, new_value, pct FROM events WHERE type = 'price_change' AND field = ? ORDER BY abs(pct) DESC, ts DESC LIMIT 25`,
      f,
    ).map((r) => ({ ...r, pct: round(r.pct as number) }));
    const tot = get<{ up: number; down: number; au: number; ad: number; n: number }>(
      `SELECT sum(pct > 0) AS up, sum(pct < 0) AS down, avg(CASE WHEN pct > 0 THEN pct END) AS au, avg(CASE WHEN pct < 0 THEN pct END) AS ad, count(*) AS n
       FROM events WHERE type = 'price_change' AND field = ?`,
      f,
    )!;
    const ageLabel = (b: string) => t(`analytics.pricing-behavior.age.${AGE_ORDER.indexOf(b)}`);
    const tk: string[] = [];
    if (tot.n) {
      tk.push(t(tot.down > tot.up ? "analytics.pricing-behavior.tk.totCuts" : "analytics.pricing-behavior.tk.totUps", { n: fmt.num(tot.n, 0), down: fmt.num(tot.down, 0), ad: fmt.pct(tot.ad), up: fmt.num(tot.up, 0), au: fmt.pct(tot.au), share: fmt.pct((tot.down / tot.n) * 100, false) }));
      const lo = byStock.filter((b) => b.offerDays > 200);
      if (lo.length >= 2) {
        const a = lo[0], b = lo[lo.length - 1];
        const ra = a.cutRate ?? 0, rb = b.cutRate ?? 0;
        const verdict = t(rb > ra * 1.3 ? "analytics.pricing-behavior.tk.stockHigh" : rb < ra / 1.3 ? "analytics.pricing-behavior.tk.stockLow" : "analytics.pricing-behavior.tk.stockNone");
        tk.push(t(rb >= ra ? "analytics.pricing-behavior.tk.stockRises" : "analytics.pricing-behavior.tk.stockFalls", { ra: fmt.num(ra), a: a.bucket, rb: fmt.num(rb), b: b.bucket, verdict }));
      }
      const ag = byAge.filter((b) => b.offerDays > 200);
      if (ag.length >= 2) {
        const a = ag[0], b = ag[ag.length - 1];
        const ra = a.cutRate ?? 0, rb = b.cutRate ?? 0;
        const lvl = rb > ra * 1.5 ? "lot" : rb > ra * 1.15 ? "some" : "little";
        tk.push(t(`analytics.pricing-behavior.tk.age.${lvl}`, { rb: fmt.num(rb), b: ageLabel(b.bucket), ra: fmt.num(ra), a: ageLabel(a.bucket) }));
      }
      if (sc.avg.n) tk.push(sentence(sc, ctx));
    }
    const dowsLong = t("analytics.timing.dowLong").split(",");
    const whenText = sc.avg.n
      ? t("analytics.pricing-behavior.when.text", {
          dow: dowsLong[sc.peakDow],
          bucket: t(`analytics.timing.bp.${BUCKETS[sc.peakBucket].id}`),
          hour: hourWindow(sc.peakHour),
          cuts: fmt.num(sc.avg.n, 0),
          udow: dowsLong[su.peakDow],
          ubucket: t(`analytics.timing.bp.${BUCKETS[su.peakBucket].id}`),
          we: fmt.pct(sc.weekday.rate ? ((sc.weekend.rate ?? 0) / sc.weekday.rate - 1) * 100 : null),
        })
      : t("analytics.timing.empty");
    return {
      takeaways: tk,
      blocks: [
        {
          kind: "note",
          tone: "accent",
          title: t("analytics.pricing-behavior.when.title"),
          info: "event_timing",
          text: whenText,
          links: [
            { href: "/insights?a=timing&m=cuts", label: t("analytics.pricing-behavior.when.linkCuts") },
            { href: "/insights?a=timing&m=ups", label: t("analytics.pricing-behavior.when.linkUps") },
          ],
        },
        { kind: "chart", title: t("analytics.pricing-behavior.c.weekly"), subtitle: t("analytics.pricing-behavior.c.weeklySub"), data: markGaps(weekly, "week", 7), x: "week", series: [{ key: "up", label: t("analytics.s.increases"), type: "bar", slot: 6, stack: "p" }, { key: "downNeg", label: t("analytics.s.cuts"), type: "bar", slot: 2, stack: "p" }] },
        { kind: "chart", title: t("analytics.pricing-behavior.c.size"), subtitle: t("analytics.common.gapsSub"), data: markGaps(weekly, "week", 7), x: "week", series: [{ key: "avgUp", label: t("analytics.s.avgIncrease"), slot: 6 }, { key: "avgDown", label: t("analytics.s.avgCut"), slot: 2 }], format: "pct" },
        { kind: "chart", title: t("analytics.pricing-behavior.c.stock"), info: "price_cut_rate", data: byStock, x: "bucket", series: [{ key: "cutRate", label: t("analytics.s.cuts"), type: "bar", slot: 2 }, { key: "upRate", label: t("analytics.s.increases"), type: "bar", slot: 6 }] },
        { kind: "chart", title: t("analytics.pricing-behavior.c.age"), info: "price_cut_rate", data: byAge.map((b) => ({ ...b, bucket: ageLabel(b.bucket) })), x: "bucket", series: [{ key: "cutRate", label: t("analytics.s.cuts"), type: "bar", slot: 2 }, { key: "upRate", label: t("analytics.s.increases"), type: "bar", slot: 6 }] },
        { kind: "chart", title: t("analytics.pricing-behavior.c.dow"), subtitle: t("analytics.pricing-behavior.c.rateSub"), info: "event_timing", data: dow, x: "dow", series: [{ key: "down", label: t("analytics.s.cuts"), type: "bar", slot: 2 }, { key: "up", label: t("analytics.s.increases"), type: "bar", slot: 6 }] },
        { kind: "chart", title: t("analytics.pricing-behavior.c.hour"), subtitle: t("analytics.pricing-behavior.c.hourSub"), info: "event_timing", data: hour, x: "h", series: [{ key: "down", label: t("analytics.s.cuts"), type: "bar", slot: 2 }, { key: "up", label: t("analytics.s.increases"), type: "bar", slot: 6 }] },
        {
          kind: "table",
          title: t("analytics.pricing-behavior.t.stock"),
          info: "price_cut_rate",
          rows: byStock,
          columns: [
            { key: "bucket", label: t("analytics.col.unitsAvailable") },
            { key: "offerDays", label: t("analytics.col.offerDays"), fmt: "int" },
            { key: "cuts", label: t("analytics.s.cuts"), fmt: "int" },
            { key: "cutRate", label: t("analytics.col.cutRate"), fmt: "num", info: "price_cut_rate" },
            { key: "cutPct", label: t("analytics.s.avgCut"), fmt: "spct" },
            { key: "upRate", label: t("analytics.col.upRate"), fmt: "num" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.pricing-behavior.t.age"),
          info: "price_cut_rate",
          rows: byAge.map((b) => ({ ...b, bucket: ageLabel(b.bucket) })),
          columns: [
            { key: "bucket", label: t("analytics.col.daysListed") },
            { key: "offerDays", label: t("analytics.col.offerDays"), fmt: "int" },
            { key: "cuts", label: t("analytics.s.cuts"), fmt: "int" },
            { key: "cutRate", label: t("analytics.col.cutRate"), fmt: "num", info: "price_cut_rate" },
            { key: "cutPct", label: t("analytics.s.avgCut"), fmt: "spct" },
            { key: "upRate", label: t("analytics.col.upRate"), fmt: "num" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.pricing-behavior.t.brand"),
          rows: byBrand,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "down", label: t("analytics.s.cuts"), fmt: "int" },
            { key: "avgDown", label: t("analytics.s.avgCut"), fmt: "spct" },
            { key: "up", label: t("analytics.s.increases"), fmt: "int" },
            { key: "avgUp", label: t("analytics.s.avgIncrease"), fmt: "spct" },
          ],
          maxHeight: 400,
        },
        {
          kind: "table",
          title: t("analytics.pricing-behavior.t.largest"),
          rows: recent,
          columns: [
            { key: "ts", label: t("analytics.col.when"), fmt: "date" },
            { key: "car_id", label: t("analytics.col.offer"), fmt: "car" },
            { key: "old_value", label: t("analytics.col.old"), fmt: "eur" },
            { key: "new_value", label: t("analytics.col.new"), fmt: "eur" },
            { key: "pct", label: t("analytics.col.change"), fmt: "spct" },
          ],
          maxHeight: 400,
        },
      ],
    };
  },
};
