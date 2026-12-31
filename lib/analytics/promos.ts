// (g) Promotions, labels & strike-through discounts.
import { all } from "@/lib/db";
import type { Analysis } from "./types";
import { diffDays, emptyResult, hasData, latestSnapshot, markGaps, mean, pivot, round, segmentsOf } from "./common";

const DS = `ds AS (SELECT max(id) AS id, day FROM snapshots WHERE complete = 1 GROUP BY day)`;
const DISC = (term: number) =>
  `CASE WHEN json_extract(o.prices_json, '$.b2c_${term}_old') > o.b2c_${term} AND o.b2c_${term} > 0
        THEN (1 - o.b2c_${term} / json_extract(o.prices_json, '$.b2c_${term}_old')) * 100 END`;
const DISC_ANY = `coalesce(${DISC(12)}, ${DISC(24)}, ${DISC(6)}, ${DISC(18)})`;

export const promos: Analysis = {
  slug: "promotions",
  glossary: ["promo_group", "strike_discount", "ab_price", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const NONE = t("analytics.promotions.noLabel");
    const gRows = all<{ day: string; groups: string | null; n: number }>(
      `WITH ${DS} SELECT ds.day, o.groups, count(*) AS n FROM obs o JOIN ds ON o.snapshot_id = ds.id GROUP BY ds.day, o.groups ORDER BY ds.day`,
    );
    const days = [...new Set(gRows.map((r) => r.day))];
    const lastDay = days[days.length - 1];
    const perDay = new Map<string, Map<string, number>>(); // group -> day -> n
    for (const r of gRows)
      for (const g of (r.groups ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
        const m = perDay.get(g) ?? perDay.set(g, new Map()).get(g)!;
        m.set(r.day, (m.get(r.day) ?? 0) + r.n);
      }
    // split each tag's presence into runs (a new run starts when the tag was absent on a sampled day,
    // or after a data gap > 7 days) -> one calendar row per run
    const segs = segmentsOf(days);
    const segOf = (d: string) => segs.findIndex((x) => d >= x.start && d <= x.end);
    type Run = { group: string; first: string; last: string; days: number; peak: number; avg: number | null; current: number; status: string; censored: string; leftCens: boolean };
    const cal: Run[] = [];
    for (const [g, m] of perDay) {
      let run: string[] = [];
      const flush = () => {
        if (!run.length) return;
        const counts = run.map((d) => m.get(d) ?? 0);
        const sg = segs[segOf(run[0])];
        const cens = [run[0] === sg?.start ? t("analytics.promotions.before") : "", run[run.length - 1] === sg?.end && run[run.length - 1] !== lastDay ? t("analytics.promotions.intoGap") : ""].filter(Boolean).join(", ");
        cal.push({
          group: g, first: run[0], last: run[run.length - 1], days: diffDays(run[0], run[run.length - 1]) + 1,
          peak: Math.max(...counts), avg: round(mean(counts), 0), current: m.get(lastDay) ?? 0,
          status: run[run.length - 1] === lastDay ? "active" : "ended", censored: cens, leftCens: run[0] === sg?.start,
        });
        run = [];
      };
      for (let i = 0; i < days.length; i++) {
        const d = days[i];
        if (m.has(d)) {
          if (run.length && segOf(run[run.length - 1]) !== segOf(d)) flush();
          run.push(d);
        } else flush();
      }
      flush();
    }
    cal.sort((a, b) => (b.last < a.last ? -1 : b.last > a.last ? 1 : b.peak - a.peak));
    const seen = new Set<string>();
    const campaigns = [...cal].sort((a, b) => b.peak - a.peak).filter((c) => !seen.has(c.group) && !!seen.add(c.group)).slice(0, 8);
    const chartTop = campaigns;
    const campData = days.map((d) => {
      const o: Record<string, unknown> = { day: d };
      chartTop.forEach((c, i) => (o["c" + i] = perDay.get(c.group)?.get(d) ?? 0));
      return o;
    });
    // labels
    const lab = all<{ day: string; label: string; n: number }>(
      `SELECT day, coalesce(label, '(none)') AS label, count(*) AS n FROM daily_cmp GROUP BY day, label ORDER BY day`,
    );
    const lp = pivot(lab, "day", "label", "n", { share: true, top: 8, other: t("analytics.common.other") });
    lp.series = lp.series.filter((s) => s.label !== "(none)").map((s, i) => ({ ...s, slot: i + 1 }));
    const lastLabels = lab.filter((r) => r.day === lab[lab.length - 1]?.day);
    const totLast = lastLabels.reduce((a, b) => a + b.n, 0);
    // discounts
    const discT = all<{ day: string; n: number; nd: number; depth: number | null }>(
      `WITH ${DS} SELECT ds.day, count(*) AS n, count(${DISC_ANY}) AS nd, avg(${DISC_ANY}) AS depth
       FROM obs o JOIN ds ON o.snapshot_id = ds.id GROUP BY ds.day ORDER BY ds.day`,
    ).map((r) => ({ day: r.day, share: round((r.nd / r.n) * 100), depth: round(r.depth) }));
    const snap = latestSnapshot();
    const disc = snap
      ? all<{ car_id: string; brand: string; label: string | null; price: number; disc: number | null }>(
          `SELECT o.car_id, c.brand, o.label, o.min_b2c AS price, ${DISC_ANY} AS disc FROM obs o JOIN cars c ON c.car_id = o.car_id WHERE o.snapshot_id = ?`,
          snap.id,
        )
      : [];
    const withDisc = disc.filter((d) => d.disc != null);
    const brandMap = new Map<string, { n: number; nd: number; s: number }>();
    for (const d of disc) {
      const b = brandMap.get(d.brand) ?? { n: 0, nd: 0, s: 0 };
      b.n++;
      if (d.disc != null) { b.nd++; b.s += d.disc; }
      brandMap.set(d.brand, b);
    }
    const byBrand = [...brandMap.entries()].map(([brand, b]) => ({ brand, n: b.n, nd: b.nd, share: round((b.nd / b.n) * 100), depth: b.nd ? round(b.s / b.nd) : null })).sort((a, b) => (b.share ?? 0) - (a.share ?? 0));
    const labelDisc = [...new Set(disc.map((d) => d.label ?? NONE))].map((l) => {
      const xs = disc.filter((d) => (d.label ?? NONE) === l);
      const wd = xs.filter((x) => x.disc != null);
      return { label: l, n: xs.length, share: round((wd.length / xs.length) * 100), depth: wd.length ? round(mean(wd.map((x) => x.disc!))) : null };
    }).sort((a, b) => b.n - a.n);
    const promoEv = all(
      `SELECT field AS campaign, sum(type = 'promo_started') AS started, sum(type = 'promo_ended') AS ended, min(ts) AS first, max(ts) AS last
       FROM events WHERE type IN ('promo_started','promo_ended') GROUP BY field ORDER BY max(ts) DESC LIMIT 50`,
    );
    const tk: string[] = [];
    const active = cal.filter((c) => c.status === "active").sort((a, b) => b.current - a.current);
    if (active.length) tk.push(t("analytics.promotions.tk.active", { n: active.length, group: active[0].group, offers: active[0].current, share: fmt.pct((active[0].current / (totLast || 1)) * 100, false) }));
    const launched = cal.filter((c) => !c.leftCens && c.peak >= 20).sort((a, b) => b.peak - a.peak);
    if (launched.length)
      tk.push(t("analytics.promotions.tk.launched", {
        list: launched.slice(0, 3).map((c) => t(c.status === "active" ? "analytics.promotions.tk.launchItemActive" : "analytics.promotions.tk.launchItem", { group: c.group, first: fmt.date(c.first), peak: c.peak, days: c.days })).join("; "),
      }));
    const stale = cal.filter((c) => c.status === "active" && /20(1\d|2[0-5])|winter23|oktoberfest|march|spring|january/i.test(c.group));
    if (stale.length) tk.push(t("analytics.promotions.tk.stale", { n: stale.length, list: stale.slice(0, 3).map((c) => c.group).join(", ") }));
    if (disc.length) tk.push(t("analytics.promotions.tk.disc", { share: fmt.pct((withDisc.length / disc.length) * 100, false), avg: fmt.pct(mean(withDisc.map((d) => d.disc!)), false), max: fmt.pct(Math.max(0, ...withDisc.map((d) => d.disc!)), false) }));
    const red = labelDisc.find((l) => l.label === "Reduziert");
    if (red) tk.push(t("analytics.promotions.tk.reduced", { n: red.n, share: fmt.pct(red.share, false), depth: fmt.pct(red.depth, false) }));
    const statusTxt = (s: string) => t(`analytics.promotions.status.${s}`);
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.promotions.c.tags"), subtitle: t("analytics.common.gapsSub"), info: "promo_group", span: 2, data: markGaps(campData), series: chartTop.map((c, i) => ({ key: "c" + i, label: c.group, slot: i + 1 })) },
        {
          kind: "table",
          title: t("analytics.promotions.t.calendar"),
          subtitle: t("analytics.promotions.t.calendarSub"),
          info: "promo_group",
          span: 2,
          rows: cal.map(({ leftCens: _l, ...c }) => ({ ...c, status: statusTxt(c.status) })),
          columns: [
            { key: "group", label: t("analytics.col.campaignTag") },
            { key: "status", label: t("analytics.col.status") },
            { key: "first", label: t("analytics.col.firstSeen"), fmt: "date" },
            { key: "last", label: t("analytics.col.lastSeen"), fmt: "date" },
            { key: "days", label: t("analytics.col.durationDays"), fmt: "int" },
            { key: "peak", label: t("analytics.col.peakOffers"), fmt: "int" },
            { key: "avg", label: t("analytics.col.avgOffers"), fmt: "int" },
            { key: "current", label: t("analytics.col.now"), fmt: "int" },
            { key: "censored", label: t("analytics.col.note") },
          ],
          maxHeight: 420,
        },
        { kind: "chart", title: t("analytics.promotions.c.labels"), subtitle: t("analytics.common.gapsSub"), info: "promo_group", data: markGaps(lp.data), series: lp.series, format: "pct" },
        { kind: "chart", title: t("analytics.promotions.c.disc"), subtitle: t("analytics.promotions.c.discSub"), info: "strike_discount", data: markGaps(discT), series: [{ key: "share", label: t("analytics.promotions.s.share") }, { key: "depth", label: t("analytics.promotions.s.depth"), slot: 2 }], format: "pct" },
        {
          kind: "table",
          title: t("analytics.promotions.t.brand"),
          info: "strike_discount",
          rows: byBrand,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "nd", label: t("analytics.col.discounted"), fmt: "int" },
            { key: "share", label: t("analytics.col.share"), fmt: "pct" },
            { key: "depth", label: t("analytics.col.avgDepth"), fmt: "pct", info: "strike_discount" },
          ],
          maxHeight: 400,
        },
        {
          kind: "table",
          title: t("analytics.promotions.t.labels"),
          info: "promo_group",
          rows: labelDisc,
          columns: [
            { key: "label", label: t("analytics.col.label") },
            { key: "n", label: t("analytics.col.offers"), fmt: "int" },
            { key: "share", label: t("analytics.col.withStrike"), fmt: "pct" },
            { key: "depth", label: t("analytics.col.avgDepth"), fmt: "pct", info: "strike_discount" },
          ],
        },
        {
          kind: "table",
          title: t("analytics.promotions.t.deepest"),
          info: "strike_discount",
          rows: [...withDisc].sort((a, b) => b.disc! - a.disc!).slice(0, 20).map((d) => ({ ...d, disc: round(d.disc) })),
          columns: [
            { key: "car_id", label: t("analytics.col.offer"), fmt: "car" },
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "label", label: t("analytics.col.label") },
            { key: "price", label: t("analytics.col.abPrice"), fmt: "eur", info: "ab_price" },
            { key: "disc", label: t("analytics.col.discount"), fmt: "pct", info: "strike_discount" },
          ],
          maxHeight: 400,
        },
        ...(promoEv.length
          ? [{
              kind: "table" as const,
              title: t("analytics.promotions.t.events"),
              info: "promo_group",
              rows: promoEv,
              columns: [
                { key: "campaign", label: t("analytics.col.campaign") },
                { key: "started", label: t("analytics.col.startEvents"), fmt: "int" as const },
                { key: "ended", label: t("analytics.col.endEvents"), fmt: "int" as const },
                { key: "first", label: t("analytics.col.first"), fmt: "date" as const },
                { key: "last", label: t("analytics.col.last"), fmt: "date" as const },
              ],
              maxHeight: 400,
            }]
          : []),
      ],
    };
  },
};
