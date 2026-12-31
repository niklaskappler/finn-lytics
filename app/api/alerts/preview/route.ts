// POST /api/alerts/preview {rule fields, days?} -> matches of historic events (default last 30 days)
import { parseRuleInput, previewRule } from "@/components/tools/lib/alerts";
import { body, json, bad } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  const p = parseRuleInput({ name: "preview", ...b });
  if (!p.ok) return bad(p.error, 400, p.code, p.vars);
  const days = Math.min(Math.max(Number(b.days) || 30, 1), 3650);
  return json({ days, ...previewRule(p.rule, days) });
}
