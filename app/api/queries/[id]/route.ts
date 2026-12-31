// GET/PATCH/DELETE /api/queries/:id  (PATCH: any of {name, sql, chart})
import { getSaved, updateSaved, deleteSaved } from "@/components/tools/lib/savedQueries";
import { body, json, bad, idParam } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  const q = id ? getSaved(id) : undefined;
  return q ? json(q) : bad("Not found", 404);
}
export async function PATCH(req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  if (!id) return bad("Invalid id");
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  const r = updateSaved(id, b);
  if (!r) return bad("Not found", 404);
  return "error" in r ? json(r, 400) : json(r);
}
export const PUT = PATCH;
export async function DELETE(_req: Request, { params }: Ctx) {
  const id = idParam((await params).id);
  if (!id) return bad("Invalid id");
  return deleteSaved(id) ? json({ ok: true }) : bad("Not found", 404);
}
