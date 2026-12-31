// GET / PUT (full rule) / PATCH ({enabled} toggle or full rule) / DELETE /api/alerts/rules/:id
import { getRule, updateRule, setRuleEnabled, deleteRule, parseRuleInput } from "@/components/tools/lib/alerts";
import { body, json, bad, idParam } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  const r = id ? getRule(id) : undefined;
  return r ? json(r) : bad("Not found", 404);
}
export async function PUT(req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  if (!id || !getRule(id)) return bad("Not found", 404);
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  const p = parseRuleInput(b);
  if (!p.ok) return bad(p.error, 400, p.code, p.vars);
  return json(updateRule(id, p.rule));
}
export async function PATCH(req: Request, ctx: Ctx) {
  const id = idParam((await ctx.params).id);
  if (!id || !getRule(id)) return bad("Not found", 404);
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  if (Object.keys(b).length === 1 && "enabled" in b) return json(setRuleEnabled(id, !!b.enabled));
  const cur = getRule(id)!;
  const p = parseRuleInput({ ...cur, ...b });
  if (!p.ok) return bad(p.error, 400, p.code, p.vars);
  return json(updateRule(id, p.rule));
}
export async function DELETE(_req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  if (!id) return bad("Invalid id");
  return deleteRule(id) ? json({ ok: true }) : bad("Not found", 404);
}
