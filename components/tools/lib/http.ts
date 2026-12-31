// Tiny helpers for route handlers.
import { NextResponse } from "next/server";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
/** Error response; `code`/`vars` let the UI show a translated message (key tools.err.<code>). */
export const bad = (error: string, status = 400, code?: string, vars?: Record<string, string | number>) =>
  NextResponse.json(code ? { error, code, vars } : { error }, { status });

export async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
export function idParam(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}
