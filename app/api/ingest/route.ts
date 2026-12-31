// GET /api/ingest -> normalized ingest status; POST /api/ingest -> triggerIngest('manual')
import { readIngestStatus, startIngest } from "@/components/tools/lib/ingest";
import { json } from "@/components/tools/lib/http";

export const dynamic = "force-dynamic";

export function GET() {
  return json(readIngestStatus());
}
export function POST() {
  const r = startIngest("manual");
  return json({ ...r, status: readIngestStatus() }, r.started ? 202 : 200);
}
