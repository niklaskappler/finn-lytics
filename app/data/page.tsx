// /data – import & data health.
import { PageHeader, Card, Stat, Grid, Table, Pill, InfoTip } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import type { TFunction } from "@/lib/i18n/config";
import type { Formatters } from "@/lib/i18n/format";
import { tOr } from "@/components/tools/lib/i18n";
import IngestPanel from "@/components/tools/IngestPanel";
import { readIngestStatus } from "@/components/tools/lib/ingest";
import {
  sourcesOverview, fileStatusTotals, recentFileErrors, snapshotRows, coverageByDay, snapshotGaps,
  tableCounts, dbFileSizes, tailIngestLog, latestSnapshot, INGEST_LOG, type DayCoverage,
} from "@/components/tools/lib/dataHealth";

export const dynamic = "force-dynamic";

const fmtBytes = (fmt: Formatters, b: number) => {
  if (!b) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return `${fmt.num(b / 1024 ** i, i ? 1 : 0)} ${u[i]}`;
};
const pctOf = (fmt: Formatters, v: number | null | undefined) => (v == null ? "–" : fmt.pct(v * 100, false));
const hourMs = (ts: string) => Date.parse(ts.replace(" ", "T") + ":00Z");
const statusTone = (s: string) => (s === "ok" ? "down" : s === "error" ? "up" : s === "duplicate" ? "accent" : "neutral") as "down" | "up" | "accent" | "neutral";

export default async function DataPage() {
  const { t, fmt } = await getI18n();
  const pct = (v: number | null | undefined) => pctOf(fmt, v);
  const bytes = (b: number) => fmtBytes(fmt, b);
  const fileStatus = (st: string | null) => (st ? tOr(t, `tools.data.status.${st}`, st) : "–");
  const status = readIngestStatus();
  const sources = sourcesOverview();
  const totals = fileStatusTotals();
  const errors = recentFileErrors();
  const snaps = snapshotRows();
  const days = coverageByDay(snaps);
  const gaps = snapshotGaps(snaps, 3);
  const counts = tableCounts();
  const sizes = dbFileSizes();
  const log = tailIngestLog(50);
  const latest = latestSnapshot();
  const totalFiles = totals.reduce((a, t) => a + t.files, 0);
  const completeSnaps = snaps.filter((s) => s.complete).length;
  // no interpolation: hours/days without a snapshot are gaps (= no data)
  const missingDays = days.filter((d) => d.snapshots === 0).length;
  const spanHours = snaps.length ? Math.round((hourMs(snaps[snaps.length - 1].ts) - hourMs(snaps[0].ts)) / 3600000) + 1 : 0;
  const missingHours = Math.max(0, spanHours - snaps.length);

  return (
    <div className="space-y-6">
      <PageHeader title={t("tools.data.title")} subtitle={t("tools.data.subtitle")} />
      <IngestPanel initial={status} />

      <Grid cols={5}>
        <Stat label={t("tools.data.stat.snapshots")} value={fmt.num(snaps.length)} hint={t("tools.data.stat.snapshotsHint", { complete: fmt.num(completeSnaps) })} info="snapshot_coverage" />
        <Stat label={t("tools.data.stat.latest")} value={latest ? fmt.date(latest.ts) : "–"} hint={latest ? t("tools.data.stat.latestHint", { coverage: pct(latest.coverage), cars: fmt.num(latest.n_cars) }) : undefined} />
        <Stat label={t("tools.data.stat.missing")} value={fmt.num(missingDays)} hint={snaps.length ? t("tools.data.stat.missingHint", { hours: fmt.num(missingHours), total: fmt.num(spanHours) }) : undefined} info="data_gaps" />
        <Stat label={t("tools.data.stat.files")} value={fmt.num(totalFiles)} hint={totals.map((x) => `${fmt.num(x.files)} ${fileStatus(x.status)}`).join(" · ") || undefined} />
        <Stat label={t("tools.data.stat.dbSize")} value={bytes(sizes.db + sizes.wal)} hint={`db ${bytes(sizes.db)} · wal ${bytes(sizes.wal)}`} />
      </Grid>

      <Card title={t("tools.data.method.title")}>
        <ul className="space-y-2 text-sm">
          <li>{t("tools.data.method.coverage")}<InfoTip id="snapshot_coverage" /></li>
          <li>{t("tools.data.method.gaps")}<InfoTip id="data_gaps" /></li>
          <li>{t("tools.data.method.noise")}<InfoTip id="noise_filter" /></li>
        </ul>
      </Card>

      <Card title={t("tools.data.sources.title")} subtitle={t("tools.data.sources.subtitle")}>
        <Table
          rows={sources}
          maxHeight={420}
          empty={t("tools.data.sources.empty")}
          columns={[
            { key: "source", label: t("tools.data.sources.source"), render: (r) => <code className="font-mono text-xs">{r.source}</code> },
            { key: "actor", label: t("tools.data.sources.actor") },
            { key: "status", label: t("tools.data.sources.status"), render: (r) => <Pill tone={statusTone(r.status)}>{fileStatus(r.status)}</Pill> },
            { key: "files", label: t("tools.data.sources.files"), align: "right", render: (r) => fmt.num(r.files) },
            { key: "bytes", label: t("tools.data.sources.size"), align: "right", render: (r) => bytes(r.bytes) },
            { key: "first_ts", label: t("tools.data.sources.first"), render: (r) => fmt.date(r.first_ts) },
            { key: "last_ts", label: t("tools.data.sources.last"), render: (r) => fmt.date(r.last_ts) },
          ]}
        />
        {errors.length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs font-medium text-up">{t("tools.data.sources.errors")}</div>
            <ul className="space-y-1 text-xs">
              {errors.map((e) => (
                <li key={e.path} className="break-all font-mono"><span className="text-muted">{e.path}</span> – {e.error ?? "?"}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={t("tools.data.coverage.title")} subtitle={t("tools.data.coverage.subtitle")} info="snapshot_coverage">
        <CoverageHeatmap days={days} t={t} fmt={fmt} />
      </Card>

      <Grid cols={2}>
        <Card title={t("tools.data.gaps.title")} subtitle={t("tools.data.gaps.subtitle", { n: fmt.num(gaps.length) })} info="data_gaps">
          <Table
            rows={gaps}
            maxHeight={360}
            empty={snaps.length ? t("tools.data.gaps.empty") : t("tools.data.coverage.none")}
            columns={[
              { key: "from", label: t("tools.data.gaps.from"), render: (r) => fmt.date(r.from) },
              { key: "to", label: t("tools.data.gaps.to"), render: (r) => fmt.date(r.to) },
              { key: "hours", label: t("tools.data.gaps.length"), align: "right", render: (r) => (r.hours >= 48 ? t("tools.data.gaps.days", { n: fmt.num(r.hours / 24) }) : t("tools.data.gaps.hours", { n: fmt.num(r.hours) })) },
            ]}
          />
        </Card>
        <Card title={t("tools.data.db.title")} subtitle={<code className="font-mono">{sizes.path}</code>}>
          <Table
            rows={counts}
            columns={[
              { key: "table", label: t("tools.data.db.table"), render: (r) => <code className="font-mono text-xs">{r.table}</code> },
              { key: "rows", label: t("tools.data.db.rows"), align: "right", render: (r) => fmt.num(r.rows) },
            ]}
          />
        </Card>
      </Grid>

      <Card title={t("tools.data.log.title")} subtitle={<span>{t("tools.data.log.subtitle")} <code className="font-mono">{INGEST_LOG}</code></span>}>
        {log ? (
          <pre className="max-h-96 overflow-auto rounded-md bg-background p-3 font-mono text-xs leading-relaxed">{log.join("\n") || t("tools.data.log.empty")}</pre>
        ) : (
          <div className="text-sm text-muted">{t("tools.data.log.none")}</div>
        )}
      </Card>
    </div>
  );
}

function cellStyle(s: DayCoverage["hours"][number]): React.CSSProperties {
  if (!s) return { background: "var(--background)" };
  if (s.complete) return { background: "var(--down)" };
  const c = Math.max(0.12, Math.min(1, s.coverage ?? 0));
  return { background: `color-mix(in srgb, var(--accent) ${Math.round(c * 85)}%, transparent)` };
}

function CoverageHeatmap({ days, t, fmt }: { days: DayCoverage[]; t: TFunction; fmt: Formatters }) {
  const pct = (v: number | null | undefined) => pctOf(fmt, v);
  if (!days.length) return <div className="py-6 text-center text-sm text-muted">{t("tools.data.coverage.none")}</div>;
  // newest first; runs of ≥ 3 empty days are collapsed into one row
  type Row = { kind: "day"; d: DayCoverage } | { kind: "empty"; from: string; to: string; n: number };
  const rows: Row[] = [];
  const rev = [...days].reverse();
  for (let i = 0; i < rev.length; ) {
    if (rev[i].snapshots === 0) {
      let j = i;
      while (j < rev.length && rev[j].snapshots === 0) j++;
      if (j - i >= 3) {
        rows.push({ kind: "empty", from: rev[j - 1].day, to: rev[i].day, n: j - i });
        i = j;
        continue;
      }
    }
    rows.push({ kind: "day", d: rev[i] });
    i++;
  }
  return (
    <div className="max-h-[560px] overflow-auto">
      <table className="text-xs">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="text-muted">
            <th className="px-2 py-1 text-left font-medium">{t("tools.data.coverage.day")}</th>
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} className="w-4 px-0 py-1 text-center font-normal tabular">{h % 3 === 0 ? h : ""}</th>
            ))}
            <th className="px-2 py-1 text-right font-medium">{t("tools.data.coverage.snaps")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("tools.data.coverage.complete")}</th>
            <th className="px-2 py-1 text-right font-medium">{t("tools.data.coverage.avg")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            if (row.kind === "empty")
              return (
                <tr key={row.from} className="text-muted">
                  <td className="whitespace-nowrap px-2 py-1 tabular" colSpan={25}>
                    {t("tools.data.coverage.emptyRun", { from: fmt.date(row.from), to: fmt.date(row.to), n: row.n })}
                  </td>
                  <td className="px-2 text-right tabular">0</td>
                  <td className="px-2 text-right tabular">0</td>
                  <td className="px-2 text-right">–</td>
                </tr>
              );
            const d = row.d;
            return (
            <tr key={d.day} className={d.snapshots === 0 ? "text-muted" : ""}>
              <td className="whitespace-nowrap px-2 py-0.5 tabular">{fmt.date(d.day)}</td>
              {d.hours.map((s, h) => (
                <td key={h} className="px-[1px] py-[1px]">
                  <div
                    className="h-3.5 w-3.5 rounded-[3px] border border-border/50"
                    style={cellStyle(s)}
                    title={s ? t("tools.data.coverage.cell", { ts: fmt.date(s.ts), coverage: pct(s.coverage), cars: s.n_cars == null ? "?" : fmt.num(s.n_cars) }) : undefined}
                  />
                </td>
              ))}
              <td className="px-2 text-right tabular">{d.snapshots}/24</td>
              <td className="px-2 text-right tabular">{d.complete}</td>
              <td className="px-2 text-right tabular">{pct(d.avg_coverage)}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
