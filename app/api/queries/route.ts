// GET /api/queries -> saved queries; POST {name, sql, chart?} -> created
import { listSaved, createSaved } from "@/components/tools/lib/savedQueries";
import { body, json, bad } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export function GET() {
  return json(listSaved());
}
export async function POST(req: Request) {
  const b = await body(req);
  if (!b) return bad("Expected JSON body {name, sql, chart?}.");
  const r = createSaved(b);
  return "error" in r ? json(r, 400) : json(r, 201);
}
