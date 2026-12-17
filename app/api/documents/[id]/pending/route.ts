import { documentsContext, fail, isUuid } from "@/lib/documents-api";
import { receiveUpload } from "@/lib/domain/documents";

export async function PUT(request: Request, { params }: RouteContext<"/api/documents/[id]/pending">) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "not_found");
  try {
    const result = await receiveUpload(context.db, context.storage, context.userId, id, request, context.limits);
    if (result === "stored") return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    return fail(result === "not_found" ? 404 : result === "expired" ? 410 : 400, result);
  } catch {
    return fail(502, "storage_failed");
  }
}
