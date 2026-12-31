// /workbench – custom SQL analysis.
import { PageHeader } from "@/components/ui";
import { all } from "@/lib/db";
import { getI18n } from "@/lib/i18n/server";
import { MESSAGES } from "@/lib/i18n/messages";
import Workbench, { type SchemaTable } from "@/components/tools/Workbench";
import { TEMPLATES, type Template } from "@/components/tools/lib/templates";
import { listSaved } from "@/components/tools/lib/savedQueries";

export const dynamic = "force-dynamic";

function loadSchema(desc: (key: string) => string | undefined): SchemaTable[] {
  const rows = all<{ tbl: string; ttype: string; col: string; ctype: string; pk: number }>(
    `SELECT m.name AS tbl, m.type AS ttype, p.name AS col, p.type AS ctype, p.pk AS pk
     FROM sqlite_master m JOIN pragma_table_info(m.name) p
     WHERE m.type IN ('table', 'view') AND m.name NOT LIKE 'sqlite_%'
     ORDER BY m.type, m.name, p.cid`,
  );
  const map = new Map<string, SchemaTable>();
  for (const r of rows) {
    let t = map.get(r.tbl);
    if (!t) { t = { name: r.tbl, type: r.ttype, desc: desc(`tools.schema.t.${r.tbl}`), columns: [] }; map.set(r.tbl, t); }
    t.columns.push({ name: r.col, type: r.ctype || "", pk: r.pk, desc: desc(`tools.schema.c.${r.tbl}.${r.col}`) });
  }
  return [...map.values()];
}

export default async function WorkbenchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { t, locale } = await getI18n();
  const initialSql = typeof sp.sql === "string" ? sp.sql : undefined;
  const desc = (key: string) => (key in MESSAGES[locale] ? t(key) : undefined);
  const templates: Template[] = TEMPLATES.map((tp) => ({ ...tp, name: t(`tools.tpl.${tp.id}.name`), description: t(`tools.tpl.${tp.id}.desc`) }));
  return (
    <div>
      <PageHeader title={t("tools.wb.title")} subtitle={t("tools.wb.subtitle")} />
      <Workbench schema={loadSchema(desc)} saved={listSaved()} templates={templates} initialSql={initialSql} />
    </div>
  );
}
