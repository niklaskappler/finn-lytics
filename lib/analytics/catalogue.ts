// (a) Catalogue dynamics, (b) fuel & body mix.
import { all } from "@/lib/db";
import type { Analysis } from "./types";
import { emptyResult, hasData, latestSegment, markGaps, pivot, round, weekSql, mean } from "./common";

export const catalogue: Analysis = {
  slug: "catalogue",
  glossary: ["relisting", "availability", "snapshot_coverage", "data_gaps", "event_timing"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const daily = all<{ day: string; offers: number; brands: number; models: number; units: number }>(
      `SELECT day, count(*) AS offers, count(DISTINCT brand) AS brands, count(DISTINCT brand || '|' || model) AS models,
              sum(availability) AS units
       FROM daily_cmp GROUP BY day ORDER BY day`,
    );
    const weekly = all<{ week: string; added: number; relisted: number; removed: number }>(
      `SELECT ${weekSql("day")} AS week, sum(type = 'car_added') AS added,
              sum(type = 'car_added' AND coalesce(json_extract(details, '$.relisted'), 0) = 1) AS relisted,
              sum(type = 'car_removed') AS removed
       FROM events WHERE type IN ('car_added','car_removed') GROUP BY week ORDER BY week`,
    ).map((r) => ({ ...r, fresh: r.added - r.relisted, removedNeg: -r.removed, net: r.added - r.removed }));
    const api = new Map(
      all<{ day: string; total: number; cov: number }>("SELECT day, max(total_results) AS total, max(coverage) AS cov FROM snapshots GROUP BY day").map((r) => [r.day, r]),
    );
    for (const d of daily as (typeof daily[number] & { api?: number; cov?: number })[]) {
      d.api = api.get(d.day)?.total;
      d.cov = round((api.get(d.day)?.cov ?? 0) * 100, 0) ?? undefined;
    }
    const seg = latestSegment();
    const last = daily[daily.length - 1];
    const segRows = seg ? daily.filter((d) => d.day >= seg.start) : daily;
    const first = segRows[0];
    const brandFlow = seg
      ? all(
          `SELECT brand, sum(type = 'car_added') AS added, sum(type = 'car_removed') AS removed,
                  sum(type = 'car_added') - sum(type = 'car_removed') AS net
           FROM events WHERE type IN ('car_added','car_removed') AND day >= date(?, '-30 days')
           GROUP BY brand ORDER BY added + removed DESC`,
          seg.end,
        )
      : [];
    const tk: string[] = [];
    if (first && last && first !== last) {
      const d = ((last.offers - first.offers) / first.offers) * 100;
      const du = first.units ? ((last.units - first.units) / first.units) * 100 : 0;
      tk.push(t("analytics.catalogue.tk.growth", { day: fmt.date(first.day), o0: fmt.num(first.offers), o1: fmt.num(last.offers), po: fmt.pct(d), u0: fmt.num(first.units), u1: fmt.num(last.units), pu: fmt.pct(du) }));
    }
    if (last) tk.push(t("analytics.catalogue.tk.today", { offers: fmt.num(last.offers), brands: last.brands, models: last.models, upo: fmt.num(last.units / last.offers) }));
    const fullWeeks = weekly.filter((w) => !seg || w.week >= seg.start).slice(1, -1);
    if (fullWeeks.length && last) {
      const a = mean(fullWeeks.map((w) => w.added)), r = mean(fullWeeks.map((w) => w.removed)), f = mean(fullWeeks.map((w) => w.fresh));
      tk.push(t("analytics.catalogue.tk.flow", { a: fmt.num(a, 0), r: fmt.num(r, 0), f: fmt.num(f, 0), share: fmt.pct(((a - f) / (a || 1)) * 100, false) }));
      tk.push(t("analytics.catalogue.tk.fresh", { share: fmt.pct((f / last.offers) * 100, false) }));
    }
    const flowTot = (brandFlow as { brand: string; added: number; removed: number }[]).reduce((a, b) => a + b.added + b.removed, 0);
    const bf = brandFlow[0] as { brand: string; added: number; removed: number } | undefined;
    if (bf && flowTot) tk.push(t("analytics.catalogue.tk.brandFlow", { brand: bf.brand, share: fmt.pct(((bf.added + bf.removed) / flowTot) * 100, false) }));
    const g = markGaps(daily);
    const gw = markGaps(weekly, "week", 7);
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.catalogue.c.offers"), subtitle: t("analytics.catalogue.c.offersSub"), info: "snapshot_coverage", data: g, series: [{ key: "offers", label: t("analytics.catalogue.s.offersTracked") }, { key: "api", label: t("analytics.catalogue.s.apiTotal"), slot: 5, dashed: true }] },
        { kind: "chart", title: t("analytics.catalogue.c.units"), info: "availability", data: g, series: [{ key: "units", label: t("analytics.col.units"), slot: 2 }] },
        { kind: "chart", title: t("analytics.catalogue.c.models"), data: g, series: [{ key: "models", label: t("analytics.col.models"), slot: 3 }, { key: "brands", label: t("analytics.col.brands"), slot: 4 }] },
        {
          kind: "chart",
          title: t("analytics.catalogue.c.flow"),
          subtitle: t("analytics.catalogue.c.flowSub"),
          info: "relisting",
          data: gw,
          x: "week",
          series: [
            { key: "fresh", label: t("analytics.s.newFirst"), type: "bar", slot: 2, stack: "f" },
            { key: "relisted", label: t("analytics.s.relisted"), type: "bar", slot: 3, stack: "f" },
            { key: "removedNeg", label: t("analytics.s.removed"), type: "bar", slot: 6, stack: "f" },
            { key: "net", label: t("analytics.s.net"), slot: 1 },
          ],
        },
        {
          kind: "table",
          title: t("analytics.catalogue.t.weekly"),
          info: "relisting",
          rows: [...weekly].reverse(),
          columns: [
            { key: "week", label: t("analytics.col.weekMon"), fmt: "date" },
            { key: "added", label: t("analytics.col.added"), fmt: "int" },
            { key: "fresh", label: t("analytics.col.ofWhichNew"), fmt: "int" },
            { key: "relisted", label: t("analytics.col.relisted"), fmt: "int", info: "relisting" },
            { key: "removed", label: t("analytics.col.removed"), fmt: "int" },
            { key: "net", label: t("analytics.col.net"), fmt: "int" },
          ],
          maxHeight: 360,
        },
        {
          kind: "table",
          title: t("analytics.catalogue.t.brandFlow"),
          rows: brandFlow,
          columns: [
            { key: "brand", label: t("analytics.col.brand"), fmt: "brand" },
            { key: "added", label: t("analytics.col.added"), fmt: "int" },
            { key: "removed", label: t("analytics.col.removed"), fmt: "int" },
            { key: "net", label: t("analytics.col.net"), fmt: "int" },
          ],
          maxHeight: 360,
        },
        {
          kind: "table",
          title: t("analytics.catalogue.t.daily"),
          info: "data_gaps",
          span: 2,
          rows: [...daily].reverse(),
          columns: [
            { key: "day", label: t("analytics.col.day"), fmt: "date" },
            { key: "offers", label: t("analytics.col.offers"), fmt: "int" },
            { key: "api", label: t("analytics.col.apiTotal"), fmt: "int" },
            { key: "cov", label: t("analytics.col.coverage"), fmt: "pct", info: "snapshot_coverage" },
            { key: "units", label: t("analytics.col.units"), fmt: "int" },
            { key: "models", label: t("analytics.col.models"), fmt: "int" },
            { key: "brands", label: t("analytics.col.brands"), fmt: "int" },
          ],
          maxHeight: 320,
        },
      ],
    };
  },
};

export const mix: Analysis = {
  slug: "mix",
  glossary: ["mix_effect", "availability", "data_gaps"],
  options: [{ param: "dim", label: "analytics.mix.opt.dim", values: [["fuel", "analytics.col.fuel"], ["cartype", "analytics.col.bodyType"], ["brand", "analytics.col.brand"]] }],
  run(p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    const dim = p.dim === "cartype" ? "cartype" : p.dim === "brand" ? "brand" : "fuel";
    const col = dim === "fuel" ? "coalesce(d.fuel, c.fuel)" : dim === "brand" ? "d.brand" : "c.cartype";
    const dimLabel = t(`analytics.mix.dim.${dim}`);
    const colLabel = t(dim === "fuel" ? "analytics.col.fuel" : dim === "brand" ? "analytics.col.brand" : "analytics.col.bodyType");
    const other = t("analytics.common.other");
    const rows = all<{ day: string; cat: string; offers: number; units: number }>(
      `SELECT d.day, coalesce(${col}, '–') AS cat, count(*) AS offers, sum(coalesce(d.availability, 0)) AS units
       FROM daily_cmp d LEFT JOIN cars c ON c.car_id = d.car_id GROUP BY d.day, cat ORDER BY d.day`,
    );
    const po = pivot(rows, "day", "cat", "offers", { share: true, type: "area", stack: "a", other });
    const pu = pivot(rows, "day", "cat", "units", { share: true, type: "area", stack: "a", other, order: po.cats.filter((c) => c !== "Other").concat(["Other"]) });
    // align unit series colors with offer series
    pu.series.forEach((s) => (s.slot = (po.series.find((o) => o.label === s.label)?.slot ?? s.slot)));
    const lastDay = rows.length ? rows[rows.length - 1].day : null;
    const seg = latestSegment();
    const firstDay = seg?.start ?? rows[0]?.day;
    const cross = (day: string | null | undefined) => {
      const r = rows.filter((x) => x.day === day);
      const to = r.reduce((a, b) => a + b.offers, 0), tu = r.reduce((a, b) => a + b.units, 0);
      return r
        .map((x) => ({ cat: x.cat, offers: x.offers, units: x.units, offerShare: round((x.offers / to) * 100), unitShare: round((x.units / tu) * 100), unitsPerOffer: round(x.units / x.offers) }))
        .sort((a, b) => b.offers - a.offers);
    };
    const now = cross(lastDay), then = cross(firstDay);
    const tk: string[] = [];
    if (now.length) {
      const top = now[0];
      tk.push(t("analytics.mix.tk.top", { cat: top.cat, dim: dimLabel, os: fmt.pct(top.offerShare, false), us: fmt.pct(top.unitShare, false) }));
      const deep = [...now].filter((x) => x.offers >= 10).sort((a, b) => (b.unitsPerOffer ?? 0) - (a.unitsPerOffer ?? 0))[0];
      const thin = [...now].filter((x) => x.offers >= 10).sort((a, b) => (a.unitsPerOffer ?? 0) - (b.unitsPerOffer ?? 0))[0];
      if (deep)
        tk.push(
          thin && thin !== deep
            ? t("analytics.mix.tk.deepThin", { deep: deep.cat, dv: fmt.num(deep.unitsPerOffer), thin: thin.cat, tv: fmt.num(thin.unitsPerOffer) })
            : t("analytics.mix.tk.deep", { deep: deep.cat, dv: fmt.num(deep.unitsPerOffer) }),
        );
      if (then.length && firstDay !== lastDay) {
        const mv = now
          .map((x) => ({ cat: x.cat, d: (x.offerShare ?? 0) - (then.find((t) => t.cat === x.cat)?.offerShare ?? 0) }))
          .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];
        if (mv) tk.push(t("analytics.mix.tk.shift", { day: fmt.date(firstDay), cat: mv.cat, pp: `${mv.d >= 0 ? "+" : ""}${fmt.num(mv.d)}` }));
      }
    }
    return {
      takeaways: tk,
      blocks: [
        { kind: "chart", title: t("analytics.mix.c.offers"), info: "mix_effect", data: markGaps(po.data), series: po.series, format: "pct", yDomain: [0, 100] },
        { kind: "chart", title: t("analytics.mix.c.units"), info: "availability", data: markGaps(pu.data), series: pu.series, format: "pct", yDomain: [0, 100] },
        {
          kind: "table",
          title: t("analytics.mix.t.on", { day: fmt.date(lastDay) }),
          span: 2,
          rows: now,
          columns: [
            { key: "cat", label: colLabel },
            { key: "offers", label: t("analytics.col.offers"), fmt: "int" },
            { key: "offerShare", label: t("analytics.col.offerShare"), fmt: "pct" },
            { key: "units", label: t("analytics.col.units"), fmt: "int" },
            { key: "unitShare", label: t("analytics.col.unitShare"), fmt: "pct" },
            { key: "unitsPerOffer", label: t("analytics.col.unitsPerOffer"), fmt: "num" },
          ],
        },
      ],
    };
  },
};
