// POST /api/query {sql} -> {columns, rows, ms, truncated, rowCount} | {error}
// Read-only connection, single statement, SELECT/WITH/EXPLAIN/PRAGMA table_info only, 5,000 row cap.
import { runReadOnlyQuery } from "@/components/tools/lib/runQuery";
import { body, json, bad } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const b = await body(req);
  if (!b) return bad("Expected JSON body {sql}.");
  const res = runReadOnlyQuery(b.sql);
  return "error" in res ? json(res, 400) : json(res);
}
