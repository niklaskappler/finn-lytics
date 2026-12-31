// Server-only: saved workbench queries (saved_queries table).
import { all, get, run } from "@/lib/db";
import { plain, plainOne } from "./plain";

export type SavedQuery = { id: number; name: string; sql: string; chart_json: string | null; created_at: string; updated_at: string };

const nowTs = () => new Date().toISOString().slice(0, 19).replace("T", " ");

export function listSaved(): SavedQuery[] {
  return plain(all<SavedQuery>("SELECT * FROM saved_queries ORDER BY updated_at DESC, id DESC"));
}
export function getSaved(id: number) {
  return plainOne(get<SavedQuery>("SELECT * FROM saved_queries WHERE id = ?", id));
}
function chartJson(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "string") {
    try { JSON.parse(v); return v; } catch { return null; }
  }
  return JSON.stringify(v);
}
export function createSaved(b: Record<string, unknown>): SavedQuery | { error: string; code: string } {
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const sql = typeof b.sql === "string" ? b.sql : "";
  if (!name) return { error: "Name is required.", code: "nameRequired" };
  if (!sql.trim()) return { error: "SQL is required.", code: "sqlRequired" };
  const t = nowTs();
  const r = run("INSERT INTO saved_queries(name, sql, chart_json, created_at, updated_at) VALUES (?,?,?,?,?)", name, sql, chartJson(b.chart ?? b.chart_json), t, t);
  return getSaved(Number(r.lastInsertRowid))!;
}
export function updateSaved(id: number, b: Record<string, unknown>): SavedQuery | { error: string; code: string } | undefined {
  const cur = getSaved(id);
  if (!cur) return undefined;
  const name = typeof b.name === "string" ? b.name.trim() : cur.name;
  if (!name) return { error: "Name must not be empty.", code: "nameEmpty" };
  const sql = typeof b.sql === "string" ? b.sql : cur.sql;
  const cj = "chart" in b || "chart_json" in b ? chartJson(b.chart ?? b.chart_json) : cur.chart_json;
  run("UPDATE saved_queries SET name=?, sql=?, chart_json=?, updated_at=? WHERE id=?", name, sql, cj, nowTs(), id);
  return getSaved(id);
}
export function deleteSaved(id: number) {
  return Number(run("DELETE FROM saved_queries WHERE id = ?", id).changes);
}
