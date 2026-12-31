// GET /api/alerts/rules -> rules; POST rule -> created
import { listRules, createRule, parseRuleInput } from "@/components/tools/lib/alerts";
import { body, json, bad } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export function GET() {
  return json(listRules());
}
export async function POST(req: Request) {
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  const p = parseRuleInput(b);
  if (!p.ok) return bad(p.error, 400, p.code, p.vars);
  return json(createRule(p.rule), 201);
}
