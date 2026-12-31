// Down payment: finn.com shows "ab … €" WITH a fixed down payment (spread over the term);
// finn-lytics' ab-price is WITHOUT. This analysis shows both prices, the down-payment terms over
// time, what the down payment means per term, and where the down-payment price is reconstructed.
import { all } from "@/lib/db";
import type { Analysis, Block } from "./types";
import { emptyResult, hasData, markGaps, round } from "./common";

const DS = `ds AS (SELECT max(id) AS id, day FROM snapshots WHERE complete = 1 GROUP BY day)`;

export const downpayment: Analysis = {
  slug: "downpayment",
  glossary: ["dp_price", "ab_price", "gross_net", "data_gaps"],
  run(_p, { t, fmt }) {
    if (!hasData()) return emptyResult(t);
    // listed offers only (colour options carry just the picker price)
    const days = all<{ day: string; amt: number | null; disc: number | null; n: number; api: number; der: number; p: number | null; dp: number | null }>(
      `WITH ${DS}
       SELECT ds.day, max(o.dp_amount) amt, max(coalesce(o.dp_discount, 0)) disc, count(*) n,
              sum(o.dp_source = 'api') api, sum(o.dp_source = 'derived') der,
              round(avg(o.min_b2c), 1) p, round(avg(o.dp_min_b2c), 1) dp
         FROM obs o JOIN ds ON o.snapshot_id = ds.id
        WHERE o.shown_as IS NULL AND o.min_b2c > 0
        GROUP BY ds.day ORDER BY ds.day`,
    );
    if (!days.length) return emptyResult(t);
    const last = days[days.length - 1];
    const amt = last.amt ?? 0, disc = last.disc ?? 0, total = amt + disc;
    const terms = all<{ term: number; n: number }>(
      `WITH ${DS} SELECT CAST(value AS INTEGER) term, count(*) n
         FROM obs o JOIN ds ON o.snapshot_id = ds.id, json_each('[' || o.terms || ']')
        WHERE ds.day = ? AND o.shown_as IS NULL GROUP BY 1 ORDER BY 1`,
      last.day,
    );

    // changes of the terms (amount / discount) – each shifts every finn.com price at once
    const changes: Record<string, unknown>[] = [];
    for (let i = 1; i < days.length; i++) {
      const a = days[i - 1], b = days[i];
      if (a.amt == null || b.amt == null) continue;
      if (a.amt !== b.amt || (a.disc ?? 0) !== (b.disc ?? 0)) {
        const before = a.amt + (a.disc ?? 0), after = b.amt + (b.disc ?? 0);
        changes.push({
          day: b.day,
          what: `${fmt.eur(a.amt)} + ${fmt.eur(a.disc ?? 0)} → ${fmt.eur(b.amt)} + ${fmt.eur(b.disc ?? 0)}`,
          eff12: -(after - before) / 12,
        });
      }
    }

    // average prices: without vs with down payment; reconstructed days dashed
    const priceRows = markGaps(days.map((d, i) => {
      const der = d.der > d.api, prevDer = i > 0 ? days[i - 1].der > days[i - 1].api : der;
      return {
        day: d.day, p: d.p,
        dp: !der || prevDer !== der ? d.dp : null,
        dpd: der || prevDer !== der ? d.dp : null,
      };
    }));
    const termRows = markGaps(days.map((d) => ({ day: d.day, amt: d.amt, disc: d.disc })));
    const srcRows = markGaps(days.map((d) => ({
      day: d.day,
      api: d.n ? round((d.api / d.n) * 100, 1) : null,
      der: d.n ? round((d.der / d.n) * 100, 1) : null,
    })));
    const anyApi = days.some((d) => d.api > 0);
    const shareDer = days.reduce((a, d) => a + d.der, 0) / Math.max(1, days.reduce((a, d) => a + d.api + d.der, 0));

    // tiny shares would round to "0 %" although reconstructed values exist
    const derPct = shareDer > 0 && shareDer < 0.001 ? `< ${fmt.pct(0.1, false)}` : fmt.pct(shareDer * 100, false);

    const blocks: Block[] = [
      {
        kind: "stats",
        items: [
          { label: t("analytics.downpayment.s.amount"), value: fmt.eur(amt), hint: t("analytics.downpayment.s.amountHint") },
          { label: t("analytics.downpayment.s.discount"), value: fmt.eur(disc), hint: t("analytics.downpayment.s.discountHint") },
          { label: t("analytics.downpayment.s.red12"), value: `−${fmt.eur(total / 12)}`, hint: t("analytics.downpayment.s.red12Hint"), info: "dp_price" },
          { label: t("analytics.downpayment.s.gap"), value: last.p != null && last.dp != null ? fmt.eur(last.p - last.dp) : "–", hint: t("analytics.downpayment.s.gapHint") },
          { label: t("analytics.downpayment.s.derived"), value: derPct, hint: anyApi ? t("analytics.downpayment.s.derivedHint") : t("analytics.downpayment.s.derivedNone") },
        ],
      },
      {
        kind: "chart", span: 2, title: t("analytics.downpayment.c.prices"), subtitle: t("analytics.downpayment.c.pricesSub"), info: "dp_price",
        data: priceRows, format: "eur",
        series: [
          { key: "p", label: t("analytics.downpayment.l.without"), step: true, slot: 1 },
          { key: "dp", label: t("analytics.downpayment.l.with"), step: true, slot: 2 },
          { key: "dpd", label: t("analytics.downpayment.l.withDerived"), step: true, slot: 2, dashed: true },
        ],
      },
      {
        kind: "table", title: t("analytics.downpayment.t.terms"), subtitle: t("analytics.downpayment.t.termsSub", { a: fmt.eur(amt), d: fmt.eur(disc) }),
        rows: terms.map((x) => ({ term: `${x.term} ${t("analytics.downpayment.months")}`, n: x.n, red: -total / x.term, redB: -total / 1.19 / x.term, total: total, saving: disc })),
        columns: [
          { key: "term", label: t("analytics.downpayment.col.term") },
          { key: "n", label: t("analytics.downpayment.col.offers"), fmt: "int", align: "right" },
          { key: "red", label: t("analytics.downpayment.col.red"), fmt: "eur", align: "right" },
          { key: "redB", label: t("analytics.downpayment.col.redB"), fmt: "eur", align: "right", info: "gross_net" },
          { key: "total", label: t("analytics.downpayment.col.total"), fmt: "eur", align: "right" },
          { key: "saving", label: t("analytics.downpayment.col.saving"), fmt: "eur", align: "right" },
        ],
      },
      {
        kind: "chart", title: t("analytics.downpayment.c.terms"), subtitle: t("analytics.downpayment.c.termsSub"),
        data: termRows, format: "eur", height: 220,
        series: [
          { key: "amt", label: t("analytics.downpayment.l.amount"), step: true, slot: 1 },
          { key: "disc", label: t("analytics.downpayment.l.discount"), step: true, slot: 3 },
        ],
      },
      changes.length
        ? {
            kind: "table", title: t("analytics.downpayment.t.changes"), subtitle: t("analytics.downpayment.t.changesSub"),
            rows: changes,
            columns: [
              { key: "day", label: t("analytics.downpayment.col.day"), fmt: "date" },
              { key: "what", label: t("analytics.downpayment.col.what"), fmt: "text" },
              { key: "eff12", label: t("analytics.downpayment.col.eff12"), fmt: "eur", align: "right" },
            ],
          }
        : { kind: "note", text: t("analytics.downpayment.noChanges") },
      {
        kind: "chart", title: t("analytics.downpayment.c.source"), subtitle: t("analytics.downpayment.c.sourceSub"),
        data: srcRows, format: "pct", height: 220,
        series: [
          { key: "api", label: t("analytics.downpayment.l.api"), type: "area", stack: "s", slot: 1 },
          { key: "der", label: t("analytics.downpayment.l.derived"), type: "area", stack: "s", slot: 8 },
        ],
      },
    ];

    const takeaways = [
      t("analytics.downpayment.k.two", { a: fmt.eur(amt), r: fmt.eur(total / 12) }),
      t("analytics.downpayment.k.saving", { d: fmt.eur(disc), a: fmt.eur(amt) }),
      changes.length ? t("analytics.downpayment.k.changes", { n: changes.length }) : t("analytics.downpayment.noChanges"),
      !anyApi
        ? t("analytics.downpayment.s.derivedNone")
        : shareDer === 0
          ? t("analytics.downpayment.k.derivedZero")
          : shareDer < 0.01
          ? t("analytics.downpayment.k.derivedRare", { p: derPct })
          : t("analytics.downpayment.k.derived", { p: derPct }),
    ];
    return { takeaways, blocks };
  },
};
