import Link from "next/link";
import { PageHeader } from "@/components/ui";
import Blocks from "@/components/analytics/Blocks";
import { ANALYSES, analysisBySlug } from "@/lib/analytics/registry";
import type { AnalysisResult } from "@/lib/analytics/types";
import { getI18n } from "@/lib/i18n/server";
import { glossaryText } from "@/lib/i18n/glossary";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function InsightsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { t, fmt, locale } = await getI18n();
  const params = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const a = analysisBySlug(params.a);
  const k = (f: string) => t(`analytics.${a.slug}.${f}`);
  const t0 = performance.now();
  let res: AnalysisResult;
  let error: string | null = null;
  try {
    res = a.run(params, { t, fmt, locale });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    res = { takeaways: [], blocks: [] };
  }
  const ms = Math.round(performance.now() - t0);
  const href = (extra: Record<string, string>) => `/insights?${new URLSearchParams({ ...(params as Record<string, string>), a: a.slug, ...extra })}`;
  const gloss = a.glossary.map((id) => ({ id, g: glossaryText(id, locale) })).filter((x) => x.g);
  return (
    <div>
      <PageHeader title={t("analytics.insights.title")} subtitle={t("analytics.insights.subtitle")} />
      <div className="flex flex-col gap-6 lg:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto lg:w-60 lg:flex-col">
          {ANALYSES.map((x) => (
            <Link
              key={x.slug}
              href={`/insights?a=${x.slug}`}
              className={`rounded-lg px-3 py-2 text-sm ${x.slug === a.slug ? "bg-card font-medium text-foreground ring-1 ring-border" : "text-muted hover:bg-card hover:text-foreground"}`}
            >
              <div className="whitespace-nowrap lg:whitespace-normal">{t(`analytics.${x.slug}.title`)}</div>
              <div className="hidden text-xs font-normal text-muted lg:block">{t(`analytics.${x.slug}.short`)}</div>
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">{k("title")}</h2>
            <span className="text-xs text-muted">{t("analytics.common.computedIn", { ms: fmt.num(ms, 0) })}</span>
          </div>
          {a.options?.map((o) => (
            <div key={o.param} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">{t(o.label)}:</span>
              {o.values.map(([v, label], i) => {
                const active = (params[o.param] ?? o.values[0][0]) === v || (!params[o.param] && i === 0);
                return (
                  <Link key={v} href={href({ [o.param]: v })} className={`rounded-full px-3 py-1 text-xs ${active ? "bg-accent/15 text-accent" : "bg-card text-muted ring-1 ring-border hover:text-foreground"}`}>
                    {t(label)}
                  </Link>
                );
              })}
            </div>
          ))}
          {a.range && (
            <form action="/insights" className="flex flex-wrap items-center gap-2 text-sm">
              {Object.entries(params)
                .filter(([key, v]) => v != null && !["from", "to", a.range!.param].includes(key))
                .map(([key, v]) => <input key={key} type="hidden" name={key} value={v} />)}
              <input type="hidden" name={a.range.param} value={a.range.value} />
              <span className="text-muted">{t("analytics.common.customRange")}:</span>
              <input type="date" name="from" defaultValue={params.from} className="rounded-md border border-border bg-card px-2 py-1 text-xs" aria-label={t("analytics.common.from")} />
              <span className="text-muted">–</span>
              <input type="date" name="to" defaultValue={params.to} className="rounded-md border border-border bg-card px-2 py-1 text-xs" aria-label={t("analytics.common.to")} />
              <button type="submit" className="rounded-full bg-card px-3 py-1 text-xs text-muted ring-1 ring-border hover:text-foreground">{t("analytics.common.apply")}</button>
            </form>
          )}
          {error && <div className="rounded-xl border border-up/40 bg-up/10 p-3 text-sm text-up">{t("analytics.common.failed", { error })}</div>}
          {res.takeaways.length > 0 && (
            <div className="rounded-xl border border-accent/30 bg-accent/5 p-4">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-accent">{t("analytics.common.takeaways")}</div>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {res.takeaways.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            </div>
          )}
          <Blocks key={`${a.slug}-${new URLSearchParams(params as Record<string, string>).toString()}`} blocks={res.blocks} />
          {/* method last: insight first, charts second, how-to-read on demand */}
          <details className="rounded-xl border border-border bg-card p-4 text-sm">
            <summary className="cursor-pointer font-medium">{t("analytics.common.about")}</summary>
            <dl className="mt-2 grid gap-2 md:grid-cols-3">
              <div><dt className="text-xs font-semibold text-muted">{t("analytics.common.what")}</dt><dd>{k("what")}</dd></div>
              <div><dt className="text-xs font-semibold text-muted">{t("analytics.common.read")}</dt><dd>{k("read")}</dd></div>
              <div><dt className="text-xs font-semibold text-muted">{t("analytics.common.caveats")}</dt><dd>{k("caveats")}</dd></div>
            </dl>
            {gloss.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-xs">
                <span className="font-semibold text-muted">{t("analytics.common.glossary")}:</span>
                {gloss.map(({ id, g }) => (
                  <Link key={id} href={`/glossary#${id}`} className="text-accent hover:underline">{g!.term}</Link>
                ))}
              </div>
            )}
          </details>
        </div>
      </div>
    </div>
  );
}
