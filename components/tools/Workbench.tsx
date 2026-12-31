"use client";
// SQL workbench: editor, schema browser, templates, saved queries, result grid + auto chart.
import { useCallback, useMemo, useRef, useState } from "react";
import type { ChartSpec, Template } from "./lib/templates";
import type { SavedQuery } from "./lib/savedQueries";
import Link from "next/link";
import { useI18n } from "@/lib/i18n/client";
import { ChartControls, ResultChart, guessChart, columnKinds, type QueryData } from "./ResultChart";
import { apiError } from "./lib/i18n";

const ROW_CAP = 5000;

/** desc = translated description (schema browser), only for documented tables/columns. */
export type SchemaTable = { name: string; type: string; desc?: string; columns: { name: string; type: string; pk: number; desc?: string }[] };
type Result = QueryData & { ms: number; truncated: boolean; rowCount: number };

const parseChart = (s: string | null): ChartSpec | null => {
  if (!s) return null;
  try {
    const c = JSON.parse(s);
    return c && typeof c === "object" && typeof c.type === "string" ? (c as ChartSpec) : null;
  } catch {
    return null;
  }
};

function toCsv(r: QueryData) {
  const esc = (v: unknown) => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [r.columns.map(esc).join(","), ...r.rows.map((row) => row.map(esc).join(","))].join("\n");
}

export default function Workbench({ schema, saved: initialSaved, templates, initialSql }: { schema: SchemaTable[]; saved: SavedQuery[]; templates: Template[]; initialSql?: string }) {
  const [sql, setSql] = useState(initialSql ?? templates[0]?.sql ?? "SELECT * FROM snapshots ORDER BY ts DESC LIMIT 100");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [chart, setChart] = useState<ChartSpec>({ type: "table" });
  const [pendingChart, setPendingChart] = useState<ChartSpec | null>(templates[0]?.chart ?? null);
  const [saved, setSaved] = useState<SavedQuery[]>(initialSaved);
  const [current, setCurrent] = useState<SavedQuery | null>(null);
  const [openTables, setOpenTables] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const { t, fmt } = useI18n();

  const run = useCallback(async (override?: string) => {
    const el = ta.current;
    const selected = el && el.selectionEnd > el.selectionStart ? el.value.slice(el.selectionStart, el.selectionEnd) : "";
    const q = override ?? (selected.trim() ? selected : sql);
    setRunning(true);
    setError(null);
    try {
      const r = await fetch("/api/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sql: q }) });
      const j = await r.json();
      if (j.error) {
        setError(apiError(j, t));
        setResult(null);
      } else {
        const res = j as Result;
        setResult(res);
        setChart((prev) => {
          const want = pendingChart ?? (prev.x && res.columns.includes(prev.x) ? prev : guessChart(res));
          // drop columns that are not in the result
          const y = (want.y ?? []).filter((c) => res.columns.includes(c));
          return { ...want, x: want.x && res.columns.includes(want.x) ? want.x : guessChart(res).x, y, split: want.split && res.columns.includes(want.split) ? want.split : undefined };
        });
        setPendingChart(null);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  }, [sql, pendingChart, t]);

  function insertAtCursor(text: string) {
    const el = ta.current;
    if (!el) return setSql((s) => s + text);
    const { selectionStart: a, selectionEnd: b } = el;
    const next = el.value.slice(0, a) + text + el.value.slice(b);
    setSql(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = a + text.length;
    });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      run();
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      insertAtCursor("  ");
    }
  }

  function loadTemplate(t: Template) {
    setSql(t.sql);
    setCurrent(null);
    setPendingChart(t.chart ?? null);
    run(t.sql);
  }
  function loadSaved(q: SavedQuery) {
    setSql(q.sql);
    setCurrent(q);
    setPendingChart(parseChart(q.chart_json));
    run(q.sql);
  }

  async function save(asNew: boolean) {
    let name = current?.name;
    if (asNew || !current) {
      name = window.prompt(t("tools.wb.promptName"), current ? t("tools.wb.copyName", { name: current.name }) : "") ?? undefined;
      if (!name?.trim()) return;
    }
    const payload = { name, sql, chart };
    const r = asNew || !current
      ? await fetch("/api/queries", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })
      : await fetch(`/api/queries/${current.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (j.error) return setNotice(apiError(j, t));
    const q = j as SavedQuery;
    setSaved((list) => [q, ...list.filter((x) => x.id !== q.id)]);
    setCurrent(q);
    setNotice(t("tools.wb.savedNotice", { name: q.name }));
    setTimeout(() => setNotice(null), 2500);
  }
  async function rename(q: SavedQuery) {
    const name = window.prompt(t("tools.wb.promptRename"), q.name);
    if (!name?.trim() || name === q.name) return;
    const r = await fetch(`/api/queries/${q.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    const j = await r.json();
    if (j.error) return setNotice(apiError(j, t));
    setSaved((list) => list.map((x) => (x.id === q.id ? j : x)));
    if (current?.id === q.id) setCurrent(j);
  }
  async function remove(q: SavedQuery) {
    if (!window.confirm(t("tools.wb.confirmDelete", { name: q.name }))) return;
    await fetch(`/api/queries/${q.id}`, { method: "DELETE" });
    setSaved((list) => list.filter((x) => x.id !== q.id));
    if (current?.id === q.id) setCurrent(null);
  }

  function downloadCsv() {
    if (!result) return;
    const blob = new Blob([toCsv(result)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(current?.name ?? "query").replace(/[^\w.-]+/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const shownSchema = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (!f) return schema;
    return schema
      .map((t) => (t.name.toLowerCase().includes(f) ? t : { ...t, columns: t.columns.filter((c) => c.name.toLowerCase().includes(f)) }))
      .filter((t) => t.name.toLowerCase().includes(f) || t.columns.length);
  }, [schema, filter]);

  const btn = "rounded-md border border-border px-3 py-1.5 text-sm hover:bg-background disabled:opacity-50";

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-4 lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:overflow-auto">
        <section className="rounded-xl border border-border bg-card p-3">
          <h2 className="mb-2 text-sm font-semibold">{t("tools.wb.schema")}</h2>
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("tools.wb.filter")} className="mb-2 w-full rounded-md border border-border bg-background px-2 py-1 text-xs" />
          <ul className="space-y-0.5 text-xs">
            {shownSchema.map((tb) => {
              const open = openTables[tb.name] || !!filter.trim();
              return (
                <li key={tb.name}>
                  <div className="flex items-center gap-1">
                    <button className="w-4 text-muted" onClick={() => setOpenTables((o) => ({ ...o, [tb.name]: !o[tb.name] }))}>{open ? "▾" : "▸"}</button>
                    <button className="font-mono font-medium hover:text-accent" onClick={() => insertAtCursor(tb.name)} title={tb.desc ?? t("tools.wb.insertTable")}>{tb.name}</button>
                    {tb.type === "view" && <span className="text-muted">{t("tools.wb.view")}</span>}
                  </div>
                  {open && (
                    <div className="mb-1 ml-5 border-l border-border pl-2">
                      {tb.desc && <p className="mb-1 text-[11px] leading-snug text-muted">{tb.desc}</p>}
                      <ul>
                        {tb.columns.map((c) => (
                          <li key={c.name}>
                            <div className="flex justify-between gap-2">
                              <button className={`truncate font-mono hover:text-accent ${c.desc ? "underline decoration-dotted decoration-muted underline-offset-2" : ""}`} onClick={() => insertAtCursor(c.name)} title={c.desc ? `${c.desc} – ${t("tools.wb.insertColumn")}` : t("tools.wb.insertColumn")}>{c.name}{c.pk ? " (pk)" : ""}</button>
                              <span className="shrink-0 text-muted">{c.type.toLowerCase()}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
            {!shownSchema.length && <li className="text-muted">{t("tools.wb.noTables")}</li>}
          </ul>
          <Link href="/glossary" className="mt-2 block text-xs text-accent hover:underline">{t("tools.wb.glossary")}</Link>
        </section>
        <section className="rounded-xl border border-border bg-card p-3">
          <h2 className="mb-2 text-sm font-semibold">{t("tools.wb.saved")}</h2>
          {saved.length ? (
            <ul className="space-y-1 text-xs">
              {saved.map((q) => (
                <li key={q.id} className={`group flex items-center justify-between gap-1 rounded px-1 ${current?.id === q.id ? "bg-accent/10" : ""}`}>
                  <button className="truncate text-left hover:text-accent" onClick={() => loadSaved(q)} title={q.sql}>{q.name}</button>
                  <span className="flex shrink-0 gap-1 text-muted opacity-60 group-hover:opacity-100">
                    <button onClick={() => rename(q)} title={t("tools.wb.renameTitle")} className="hover:text-foreground">{t("tools.wb.rename")}</button>
                    <button onClick={() => remove(q)} title={t("tools.wb.deleteTitle")} className="hover:text-up">×</button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">{t("tools.wb.nothingSaved")}</p>
          )}
        </section>
        <section className="rounded-xl border border-border bg-card p-3">
          <h2 className="mb-2 text-sm font-semibold">{t("tools.wb.templates")}</h2>
          <ul className="space-y-1 text-xs">
            {templates.map((tp) => (
              <li key={tp.id}>
                <button className="text-left hover:text-accent" onClick={() => loadTemplate(tp)} title={tp.description}>{tp.name}</button>
              </li>
            ))}
          </ul>
        </section>
      </aside>

      <div className="min-w-0 space-y-4">
        <section className="rounded-xl border border-border bg-card p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              {current ? <span>{t("tools.wb.current")} <b>{current.name}</b></span> : <span className="text-muted">{t("tools.wb.unsaved")}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {notice && <span className="text-xs text-muted">{notice}</span>}
              <button className={btn} onClick={() => save(false)}>{current ? t("tools.wb.save") : t("tools.wb.saveDots")}</button>
              {current && <button className={btn} onClick={() => save(true)}>{t("tools.wb.saveAs")}</button>}
              <button onClick={() => run()} disabled={running} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" title={t("tools.wb.runTitle")}>
                {running ? t("tools.wb.running") : t("tools.wb.run")}
              </button>
            </div>
          </div>
          <textarea
            ref={ta}
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            rows={Math.min(24, Math.max(8, sql.split("\n").length + 1))}
            className="w-full resize-y rounded-md border border-border bg-background p-3 font-mono text-[13px] leading-relaxed outline-none focus:border-accent"
          />
          <p className="mt-1 text-xs text-muted">{t("tools.wb.hint", { max: fmt.num(ROW_CAP) })}</p>
        </section>

        {error && <div className="rounded-xl border border-up/40 bg-up/10 p-3 font-mono text-sm text-up">{error}</div>}

        {result && (
          <>
            <section className="rounded-xl border border-border bg-card p-3">
              <ChartControls data={result} spec={chart} onChange={setChart} />
              {chart.type !== "table" && <div className="mt-3"><ResultChart data={result} spec={chart} /></div>}
            </section>
            <section className="rounded-xl border border-border bg-card p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span className="tabular">
                  {t("tools.wb.rows", { n: result.rowCount, count: fmt.num(result.rowCount) })} · {fmt.num(result.ms)} ms
                  {result.truncated && <span className="ml-2 text-up">{t("tools.wb.truncated", { max: fmt.num(ROW_CAP) })}</span>}
                </span>
                <button className={btn} onClick={downloadCsv} disabled={!result.rows.length}>{t("tools.wb.csv")}</button>
              </div>
              <ResultGrid data={result} />
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function ResultGrid({ data }: { data: QueryData }) {
  const { t } = useI18n();
  const kinds = useMemo(() => columnKinds(data), [data]);
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const order = useMemo(() => {
    const idx = data.rows.map((_, i) => i);
    if (!sort || sort.col >= data.columns.length) return idx;
    const { col, dir } = sort;
    return idx.sort((a, b) => {
      const x = data.rows[a][col], y = data.rows[b][col];
      if (x == null) return y == null ? a - b : 1; // NULL always last
      if (y == null) return -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return c === 0 ? a - b : c * dir;
    });
  }, [data, sort]);
  const click = (i: number) => {
    const first: 1 | -1 = kinds[i] === "num" ? -1 : 1;
    setSort((s) => (!s || s.col !== i ? { col: i, dir: first } : s.dir === first ? { col: i, dir: (-first) as 1 | -1 } : null));
  };
  if (!data.columns.length) return <div className="py-6 text-center text-sm text-muted">{t("tools.wb.noColumns")}</div>;
  return (
    <div className="max-h-[560px] overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
          <tr className="text-left text-muted">
            <th className="px-2 py-1.5 text-right font-normal">#</th>
            {data.columns.map((c, i) => (
              <th key={i} aria-sort={sort?.col === i ? (sort.dir === 1 ? "ascending" : "descending") : undefined} className={`whitespace-nowrap px-2 py-1.5 font-mono font-medium ${kinds[i] === "num" ? "text-right" : ""}`}>
                <button type="button" onClick={() => click(i)} className={`hover:text-foreground ${sort?.col === i ? "text-foreground" : ""}`}>
                  {c}{sort?.col === i ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono">
          {order.map((ri, i) => { const r = data.rows[ri]; return (
            <tr key={ri} className="border-t border-border/60 hover:bg-background/60">
              <td className="px-2 py-1 text-right text-muted tabular">{i + 1}</td>
              {r.map((v, j) => (
                <td key={j} className={`max-w-[28rem] truncate whitespace-nowrap px-2 py-1 ${kinds[j] === "num" ? "text-right tabular" : ""}`} title={v == null ? "NULL" : String(v)}>
                  {v == null ? <span className="text-muted">NULL</span> : String(v)}
                </td>
              ))}
            </tr>
          ); })}
          {!data.rows.length && (
            <tr><td colSpan={data.columns.length + 1} className="py-6 text-center text-muted">{t("tools.wb.noRows")}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
