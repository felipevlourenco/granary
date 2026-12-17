import { completeUpload } from "@/lib/domain/documents";
import { documentsContext, fail, isUuid, json } from "@/lib/documents-api";

/**
 * T186: the browser says the bytes are uploaded. They are read back, checked and only then served: this answer, not the
 * browser's own success, is what says a document is ready. Safe to call again.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "not_found");
  try {
    const done = await completeUpload(context.db, context.storage, context.userId, id, context.limits);
    if (done.ok) return json({ state: done.state });
    if (done.reason === "rejected") return json({ error: "rejected", why: done.why }, 422);
    return fail({ not_found: 404, not_uploaded: 409, expired: 410 }[done.reason], done.reason);
  } catch (error) {
    // Only storage's own messages ("Object storage put failed (403)") are logged: they never hold a URL or a key. A database error can hold the values.
    if (error instanceof Error && error.message.startsWith("Object storage")) console.error(`documents complete: ${error.message}`);
    return fail(502, "storage_failed");
  }
}
