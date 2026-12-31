// GET /api/alerts/hits[?unread=1&limit=N] -> {unread, hits}
// POST /api/alerts/hits {action:'read'|'unread', ids:number[]} | {action:'read_all'}
import { listHits, unreadCount, markRead } from "@/components/tools/lib/alerts";
import { body, json, bad } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const u = new URL(req.url);
  const limit = Math.min(Math.max(Number(u.searchParams.get("limit")) || 200, 1), 2000);
  return json({ unread: unreadCount(), hits: listHits({ unreadOnly: u.searchParams.get("unread") === "1", limit }) });
}
export async function POST(req: Request) {
  const b = await body(req);
  if (!b) return bad("Expected JSON body.");
  const action = b.action;
  let changed = 0;
  if (action === "read_all") changed = markRead("all", true);
  else if (action === "read" || action === "unread") {
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (!ids.length) return bad("ids required");
    changed = markRead(ids, action === "read");
  } else return bad("action must be read, unread or read_all");
  return json({ ok: true, changed, unread: unreadCount() });
}
