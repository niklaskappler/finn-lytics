// Server-only: executes validated workbench SQL on a fresh read-only connection.
import { openReadOnly, DB_PATH } from "@/lib/db";
import fs from "node:fs";
import { checkReadOnlySql } from "./sqlGuard";

export const ROW_CAP = 5000;

export type QueryResult =
  | { columns: string[]; rows: unknown[][]; ms: number; truncated: boolean; rowCount: number }
  | { error: string; code?: string; vars?: Record<string, string> };

function cell(v: unknown): unknown {
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Uint8Array) return `<blob ${v.byteLength} B>`;
  return v;
}

export function runReadOnlyQuery(sqlIn: unknown, cap = ROW_CAP): QueryResult {
  const g = checkReadOnlySql(sqlIn);
  if (!g.ok) return { error: g.error, code: g.code, vars: g.vars };
  if (!fs.existsSync(DB_PATH)) return { error: `Database not found at ${DB_PATH}`, code: "dbMissing", vars: { path: DB_PATH } };
  const t0 = performance.now();
  let conn: ReturnType<typeof openReadOnly> | null = null;
  try {
    conn = openReadOnly();
    conn.exec("PRAGMA query_only = 1;");
    const stmt = conn.prepare(g.sql);
    stmt.setReturnArrays(true);
    const columns = stmt.columns().map((c: { name: string }) => c.name);
    const rows: unknown[][] = [];
    let truncated = false;
    for (const r of stmt.iterate() as Iterable<unknown[]>) {
      if (rows.length >= cap) { truncated = true; break; }
      rows.push(r.map(cell));
    }
    return { columns, rows, ms: Math.round((performance.now() - t0) * 10) / 10, truncated, rowCount: rows.length };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally {
    try { conn?.close(); } catch { /* ignore */ }
  }
}
