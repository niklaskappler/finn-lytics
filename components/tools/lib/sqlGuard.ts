// Validation for user-supplied workbench SQL (server side).
// The real write protection is the read-only connection; this adds: single statement only,
// and only SELECT / WITH / EXPLAIN / VALUES / a few introspection PRAGMAs.

/** Replace string literals, quoted identifiers and comments by spaces so keywords/semicolons can be scanned. */
export function stripLiterals(sql: string): string {
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      while (i < n && sql[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      out += " ";
    } else if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      i++;
      while (i < n) {
        if (sql[i] === close) {
          if (close !== "]" && sql[i + 1] === close) { i += 2; continue; } // escaped quote
          break;
        }
        i++;
      }
      i++;
      out += c === "'" ? " '' " : " _q_ ";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const ALLOWED_PRAGMAS = ["table_info", "table_xinfo", "index_list", "index_info", "foreign_key_list"];

export type GuardResult = { ok: true; sql: string } | { ok: false; error: string; code: string; vars?: Record<string, string> };

export function checkReadOnlySql(input: unknown): GuardResult {
  if (typeof input !== "string" || !input.trim()) return { ok: false, error: "No SQL given.", code: "noSql" };
  if (input.length > 100_000) return { ok: false, error: "SQL too long.", code: "tooLong" };
  const code = stripLiterals(input).replace(/[\s;]+$/, "");
  if (!code.trim()) return { ok: false, error: "SQL contains only comments.", code: "onlyComments" };
  if (code.includes(";")) return { ok: false, error: "Only a single statement is allowed (remove the extra ';').", code: "multi" };
  const kw = /^\s*([A-Za-z]+)/.exec(code)?.[1]?.toUpperCase();
  if (kw === "SELECT" || kw === "WITH" || kw === "EXPLAIN" || kw === "VALUES") {
    // no `EXPLAIN <write>` sneaking through (harmless on a read-only connection, but keep it tidy)
    if (kw === "EXPLAIN" && /\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|ATTACH|DETACH|REPLACE|VACUUM|REINDEX)\b/i.test(code))
      return { ok: false, error: "EXPLAIN is only allowed for read queries.", code: "explainWrite" };
    return { ok: true, sql: input.trim().replace(/;\s*$/, "") };
  }
  if (kw === "PRAGMA") {
    const m = /^\s*PRAGMA\s+(?:main\.)?([A-Za-z_]+)\s*\(/i.exec(code);
    if (m && ALLOWED_PRAGMAS.includes(m[1].toLowerCase())) return { ok: true, sql: input.trim().replace(/;\s*$/, "") };
    return { ok: false, error: `Only PRAGMA ${ALLOWED_PRAGMAS.join("/")}(…) is allowed.`, code: "pragma", vars: { list: ALLOWED_PRAGMAS.join("/") } };
  }
  return { ok: false, error: `Only read queries are allowed (SELECT, WITH, EXPLAIN, PRAGMA table_info). Got: ${kw ?? "?"}`, code: "readOnly", vars: { kw: kw ?? "?" } };
}
