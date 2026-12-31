// FINN revenue – an ESTIMATE from the public catalogue (FINN does not publish these numbers).
//  bookings      ≈ units out (stock fell while the offer stayed listed; lower bound)
//  contract value = monthly rate × term  (12-month rate if bookable, else the cheapest listed term)
//  run-rate       = Σ monthly rates of observed bookings whose term is still running in a month
//                   (only bookings seen in the data → too low in the first months and after gaps)
//  vehicle value  = UPE (msrp) of the booked cars
// Only days with a complete scrape count; months with < MIN_COVER of such days stay empty (no extrapolation).
import { all } from "@/lib/db";
import type { Analysis, Block } from "./types";
import { emptyResult, hasData, round } from "./common";

const MIN_COVER = 0.6;
const RATE = `CASE WHEN d.b2c_12 > 0 THEN d.b2c_12 WHEN d.b2c_6 > 0 THEN d.b2c_6 WHEN d.b2c_24 > 0 THEN d.b2c_24 WHEN d.b2c_18 > 0 THEN d.b2c_18 ELSE d.min_b2c END`;
const MONTHS = `CASE WHEN d.b2c_12 > 0 THEN 12 WHEN d.b2c_6 > 0 THEN 6 WHEN d.b2c_24 > 0 THEN 24 WHEN d.b2c_18 > 0 THEN 18 ELSE 12 END`;
const monthAdd = (m: string, n: number) => {
  const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n;
  return `${y + Math.floor(mo / 12)}-${String(((mo % 12) + 12) % 12 + 1).padStart(2, "0")}`;
};
const daysIn = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();

type B = { m: string; brand: string; model: string; fuel: string | null; cartype: string | null; mo: number; u: number; rate: number; cv: number; val: number | null };

export const revenue: Analysis = {
  slug: "revenue",
  glossary: ["units_out", "ab_price", "term_price", "leasing_factor", "data_gaps"],
  options: [{ param: "vat", label: "analytics.revenue.opt.vat", values: [["gross", "analytics.revenue.opt.gross"], ["net", "analytics.revenue.opt.net"]] }],
  run(p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const net = p.vat === "net";
    const k = net ? 1 / 1.19 : 1;
    const cover = new Map(all<{ m: string; n: number }>(
      `SELECT substr(day, 1, 7) m, count(*) n FROM (SELECT DISTINCT substr(ts, 1, 10) day FROM snapshots WHERE complete = 1) GROUP BY 1`,
    ).map((r) => [r.m, r.n]));
    const goodDays = all<{ day: string }>(`SELECT DISTINCT substr(ts, 1, 10) day FROM snapshots WHERE complete = 1`).map((r) => r.day);
    if (!goodDays.length) return emptyResult(t);
    // bookings on days with a complete scrape only
    const rows = all<B>(
      `SELECT substr(d.day, 1, 7) m, d.brand, d.model, d.fuel, c.cartype, ${MONTHS} mo,
              sum(d.units_out) u, sum(d.units_out * ${RATE}) rate, sum(d.units_out * ${RATE} * ${MONTHS}) cv, sum(d.units_out * d.msrp) val
         FROM daily_cmp d JOIN cars c ON c.car_id = d.car_id
        WHERE d.units_out > 0 AND d.day IN (SELECT DISTINCT substr(ts, 1, 10) FROM snapshots WHERE complete = 1)
        GROUP BY 1, 2, 3, 4, 5, 6`,
    ).map((r) => ({ ...r, rate: r.rate * k, cv: r.cv * k }));
    if (!rows.length) return emptyResult(t);

    const first = goodDays.slice().sort()[0].slice(0, 7);
    const lastDay = goodDays.slice().sort().at(-1)!;
    const lastM = lastDay.slice(0, 7);
    const months: string[] = [];
    for (let m = first; m <= lastM; m = monthAdd(m, 1)) months.push(m);
    const ok = (m: string) => (cover.get(m) ?? 0) / daysIn(m) >= MIN_COVER;
    const full = (m: string) => m < lastM; // current month still running
    const okFull = months.filter((m) => ok(m) && full(m));
    const lastFull = okFull.at(-1) ?? null;

    // per month totals
    const per = new Map<string, { u: number; cv: number; rate: number; val: number }>();
    for (const r of rows) {
      const x = per.get(r.m) ?? { u: 0, cv: 0, rate: 0, val: 0 };
      x.u += r.u; x.cv += r.cv; x.rate += r.rate; x.val += r.val ?? 0;
      per.set(r.m, x);
    }
    // run-rate: each booking pays its rate from the booking month for `mo` months
    const TOPB = [...rows.reduce((m, r) => m.set(r.brand, (m.get(r.brand) ?? 0) + r.cv), new Map<string, number>())]
      .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([b]) => b);
    const OTHER = t("analytics.revenue.other");
    const mrr = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const key = TOPB.includes(r.brand) ? r.brand : OTHER;
      for (let i = 0; i < r.mo; i++) {
        const m = monthAdd(r.m, i);
        if (m > lastM) break;
        const x = mrr.get(m) ?? {};
        x[key] = (x[key] ?? 0) + r.rate;
        mrr.set(m, x);
      }
    }
    // the first 12 months after data start (and the months after long gaps) miss earlier bookings
    const rampEnd = monthAdd(first, 12);
    // shown only once 12 months of bookings are observed (before that earlier subscriptions are missing)
    const mrrRows = months.filter((m) => m >= rampEnd).map((m) => ({ day: `${m}-01`, ...(mrr.get(m) ?? {}) }));
    const mrrNow = Object.values(mrr.get(lastFull ?? lastM) ?? {}).reduce((a, v) => a + v, 0);

    const firstOk = months.find(ok) ?? first;
    const monthRows = months.filter((m) => m >= firstOk).map((m) => {
      const x = per.get(m);
      const good = ok(m);
      return {
        day: `${m}-01`,
        cv: good && x ? round(x.cv / 1e6, 2) : null,
        val: good && x ? round(x.val / 1e6, 1) : null,
        u: good && x ? x.u : null,
      };
    });
    const lf = per.get(lastFull ?? "") ?? null;

    const group = (key: (r: B) => string) => {
      const m = new Map<string, { k: string; u: number; rate: number; cv: number; val: number }>();
      for (const r of rows) {
        if (!okFull.includes(r.m) && r.m !== lastM) continue;
        const kk = key(r) || "–";
        const x = m.get(kk) ?? { k: kk, u: 0, rate: 0, cv: 0, val: 0 };
        x.u += r.u; x.rate += r.rate; x.cv += r.cv; x.val += r.val ?? 0;
        m.set(kk, x);
      }
      const tot = [...m.values()].reduce((a, x) => a + x.cv, 0);
      return [...m.values()].sort((a, b) => b.cv - a.cv).map((x) => ({
        k: x.k, u: x.u, avg: x.u ? x.rate / x.u : null, cv: x.cv, share: tot ? (x.cv / tot) * 100 : null,
        val: x.val, ratio: x.val ? (x.cv / x.val) * 100 : null,
      }));
    };
    // last 12 usable months for the breakdowns
    const win = okFull.slice(-12);
    const inWin = (r: B) => win.includes(r.m);
    const brandRows = group((r) => (inWin(r) ? r.brand : "")).filter((r) => r.k !== "–");
    const modelRows = group((r) => (inWin(r) ? `${r.brand} ${r.model}` : "")).filter((r) => r.k !== "–").slice(0, 25);
    const fuelRows = group((r) => (inWin(r) ? r.fuel ?? t("analytics.revenue.unknown") : "")).filter((r) => r.k !== "–");
    const termRows = group((r) => (inWin(r) ? `${r.mo} ${t("analytics.revenue.months")}` : "")).filter((r) => r.k !== "–");
    const sumWin = brandRows.reduce((a, r) => ({ cv: a.cv + r.cv, val: a.val + r.val, u: a.u + r.u }), { cv: 0, val: 0, u: 0 });

    const ml = (m: string | null) => (m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : "–");
    const eurM = (v: number) => `${fmt.num(round(v / 1e6, 1))} Mio. €`;
    const cols = (label: string) => [
      { key: "k", label, fmt: "text" as const },
      { key: "u", label: t("analytics.revenue.col.bookings"), fmt: "int" as const, align: "right" as const, info: "units_out" },
      { key: "avg", label: t("analytics.revenue.col.avgRate"), fmt: "eur" as const, align: "right" as const },
      { key: "cv", label: t("analytics.revenue.col.cv"), fmt: "eur" as const, align: "right" as const },
      { key: "share", label: t("analytics.revenue.col.share"), fmt: "pct" as const, align: "right" as const },
      { key: "val", label: t("analytics.revenue.col.val"), fmt: "eur" as const, align: "right" as const },
      { key: "ratio", label: t("analytics.revenue.col.ratio"), fmt: "pct" as const, align: "right" as const },
    ];
    const series = [...TOPB, OTHER].map((b, i) => ({ key: b, label: b, type: "bar" as const, stack: "m", slot: i + 1 }));

    const blocks: Block[] = [
      {
        kind: "stats",
        items: [
          { label: t("analytics.revenue.s.cv", { m: ml(lastFull) }), value: lf ? eurM(lf.cv) : "–", hint: t("analytics.revenue.s.cvHint", { n: fmt.num(lf?.u ?? 0) }) },
          { label: t("analytics.revenue.s.mrr"), value: eurM(mrrNow), hint: t("analytics.revenue.s.mrrHint") },
          { label: t("analytics.revenue.s.val", { m: ml(lastFull) }), value: lf ? eurM(lf.val) : "–", hint: t("analytics.revenue.s.valHint") },
          { label: t("analytics.revenue.s.avg"), value: lf && lf.u ? fmt.eur(lf.rate / lf.u) : "–", hint: net ? t("analytics.revenue.opt.net") : t("analytics.revenue.opt.gross") },
          { label: t("analytics.revenue.s.ratio"), value: sumWin.val ? fmt.pct((sumWin.cv / sumWin.val) * 100, false) : "–", hint: t("analytics.revenue.s.ratioHint") },
        ],
      },
      {
        kind: "chart", span: 2, title: t("analytics.revenue.c.mrr"), subtitle: t("analytics.revenue.c.mrrSub", { d: ml(rampEnd) }),
        data: mrrRows, format: "eur", height: 300, yDomain: [0, "auto"],
        series,
      },
      {
        kind: "chart", title: t("analytics.revenue.c.cv"), subtitle: t("analytics.revenue.c.cvSub"), info: "units_out",
        data: monthRows, height: 240, yDomain: [0, "auto"], series: [{ key: "cv", label: t("analytics.revenue.l.cvMio"), type: "bar", slot: 1 }],
      },
      {
        kind: "chart", title: t("analytics.revenue.c.val"), subtitle: t("analytics.revenue.c.valSub"),
        data: monthRows, height: 240, yDomain: [0, "auto"], series: [{ key: "val", label: t("analytics.revenue.l.valMio"), type: "bar", slot: 3 }],
      },
      { kind: "table", span: 2, title: t("analytics.revenue.t.brand"), subtitle: t("analytics.revenue.t.windowSub", { n: win.length }), rows: brandRows, columns: cols(t("analytics.revenue.col.brand")), maxHeight: 420 },
      { kind: "table", title: t("analytics.revenue.t.fuel"), subtitle: t("analytics.revenue.t.windowSub", { n: win.length }), rows: fuelRows, columns: cols(t("analytics.revenue.col.fuel")) },
      { kind: "table", title: t("analytics.revenue.t.term"), subtitle: t("analytics.revenue.t.termSub"), rows: termRows, columns: cols(t("analytics.revenue.col.term")) },
      { kind: "table", span: 2, title: t("analytics.revenue.t.model"), subtitle: t("analytics.revenue.t.windowSub", { n: win.length }), rows: modelRows, columns: cols(t("analytics.revenue.col.model")), maxHeight: 460 },
      {
        kind: "table", span: 2, title: t("analytics.revenue.t.months"), subtitle: t("analytics.revenue.t.monthsSub", { p: Math.round(MIN_COVER * 100) }),
        rows: months.slice().reverse().map((m) => {
          const x = per.get(m);
          return { m: `${m}-01`, days: cover.get(m) ?? 0, ok: ok(m) ? (full(m) ? t("analytics.revenue.ok") : t("analytics.revenue.running")) : t("analytics.revenue.incomplete"), u: x?.u ?? 0, cv: x?.cv ?? 0, val: x?.val ?? 0 };
        }),
        columns: [
          { key: "m", label: t("analytics.revenue.col.month"), fmt: "date" },
          { key: "days", label: t("analytics.revenue.col.days"), fmt: "int", align: "right", info: "data_gaps" },
          { key: "ok", label: t("analytics.revenue.col.status"), fmt: "text" },
          { key: "u", label: t("analytics.revenue.col.bookings"), fmt: "int", align: "right" },
          { key: "cv", label: t("analytics.revenue.col.cv"), fmt: "eur", align: "right" },
          { key: "val", label: t("analytics.revenue.col.val"), fmt: "eur", align: "right" },
        ],
        maxHeight: 360,
      },
    ];
    const top = brandRows[0];
    const ev = fuelRows.find((r) => /elektro/i.test(r.k));
    const takeaways = [
      t("analytics.revenue.k.estimate"),
      lf ? t("analytics.revenue.k.month", { m: ml(lastFull), n: fmt.num(lf.u), cv: eurM(lf.cv), val: eurM(lf.val) }) : "",
      t("analytics.revenue.k.mrr", { v: eurM(mrrNow), y: eurM(mrrNow * 12) }),
      top ? t("analytics.revenue.k.top", { b: top.k, p: fmt.pct(top.share, false), n: win.length }) : "",
      ev ? t("analytics.revenue.k.ev", { p: fmt.pct(ev.share, false) }) : "",
      sumWin.val ? t("analytics.revenue.k.ratio", { p: fmt.pct((sumWin.cv / sumWin.val) * 100, false) }) : "",
    ].filter(Boolean);
    return { takeaways, blocks };
  },
};
