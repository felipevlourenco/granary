import { type InitRefusal, initUpload } from "@/lib/domain/documents";
import { documentsContext, fail, json } from "@/lib/documents-api";

const STATUS: Record<InitRefusal, number> = { invalid_filename: 400, invalid_size: 400, invalid_checksum: 400, too_large: 413, quota: 413, too_many_pending: 429, rate_limited: 429, not_available: 409 };

/**
 * Reserve a document and return its guarded PUT route. Retries reuse the same reservation.
 */
export async function POST(request: Request) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const body = (await request.json().catch(() => null)) as { filename?: unknown; size?: unknown; sha256?: unknown; clientRef?: unknown } | null;
  if (!body || typeof body !== "object") return fail(400, "invalid_body");
  const { db, userId, limits } = context;
  try {
    const started = await initUpload(db, userId, { filename: String(body.filename), size: Number(body.size), sha256: String(body.sha256), clientRef: typeof body.clientRef === "string" ? body.clientRef : undefined }, limits);
    if (!started.ok) return fail(STATUS[started.reason], started.reason);
    return json(started, started.state === "ready" ? 200 : 201);
  } catch {
    return fail(502, "storage_failed");
  }
}
