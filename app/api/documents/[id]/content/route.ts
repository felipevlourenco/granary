import { readDocument } from "@/lib/domain/documents";
import { documentsContext, fail, isUuid } from "@/lib/documents-api";

/** A header-safe name: ASCII for the plain parameter, the real one percent-encoded (RFC 5987) for the other. */
const disposition = (kind: "inline" | "attachment", filename: string) =>
  `${kind}; filename="${filename.replace(/[^\x20-\x7e]/g, "_").replace(/[\\"]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/**
 * T186: the PDF of a ready document, streamed through the app so the session and the owner are checked on every request
 * (no URL to storage is ever handed out). `?download=1` asks for a download instead of showing it. Never cached.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "not_found");
  try {
    const found = await readDocument(context.db, context.storage, context.userId, id, context.limits);
    if (!found) return fail(404, "not_found");
    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(found.bytes as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(found.bytes.length),
        "Content-Disposition": disposition(download ? "attachment" : "inline", found.filename),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch {
    return fail(502, "storage_failed");
  }
}
