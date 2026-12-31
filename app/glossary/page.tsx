import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";
import { GLOSSARY, type GlossaryGroup } from "@/lib/i18n/glossary";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";
const GROUPS: GlossaryGroup[] = ["price", "index", "stock", "data", "forecast"];

export default async function GlossaryPage() {
  const { locale, t } = await getI18n();
  return (
    <div className="grid gap-8 lg:grid-cols-[200px_1fr]">
      <aside className="hidden lg:block">
        <nav className="sticky top-16 space-y-4 text-sm">
          {GROUPS.map((g) => (
            <div key={g}>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{t(`glossary.group.${g}`)}</div>
              {GLOSSARY.filter((e) => e.group === g).map((e) => (
                <a key={e.id} href={`#${e.id}`} className="block py-0.5 text-muted hover:text-foreground">{e[locale].term}</a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div>
        <PageHeader title={t("glossary.title")} subtitle={t("glossary.subtitle")} />
        {GROUPS.map((g) => (
          <section key={g} className="mb-10">
            <h2 className="mb-3 text-lg font-semibold">{t(`glossary.group.${g}`)}</h2>
            <div className="space-y-3">
              {GLOSSARY.filter((e) => e.group === g).map((e) => {
                const x = e[locale];
                return (
                  <article key={e.id} id={e.id} className="scroll-mt-20 rounded-xl border border-border bg-card p-4 target:border-accent target:ring-2 target:ring-accent/30">
                    <h3 className="font-semibold">{x.term}</h3>
                    <p className="mt-1 text-sm">{x.short}</p>
                    <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[140px_1fr]">
                      {x.formula && (<><dt className="text-muted">{t("glossary.formula")}</dt><dd>{x.formula}</dd></>)}
                      {x.read && (<><dt className="text-muted">{t("glossary.read")}</dt><dd>{x.read}</dd></>)}
                      {x.example && (<><dt className="text-muted">{t("glossary.example")}</dt><dd>{x.example}</dd></>)}
                      {x.caveats && (<><dt className="text-muted">{t("glossary.caveats")}</dt><dd>{x.caveats}</dd></>)}
                      <dt className="text-muted">{t("glossary.usedIn")}</dt>
                      <dd className="flex flex-wrap gap-2">
                        {e.usedIn.map((u) => <Link key={u} href={u} className="text-accent hover:underline">{u}</Link>)}
                      </dd>
                    </dl>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
