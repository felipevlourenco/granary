import { deleteDocument, getDocument } from "@/lib/domain/documents";
import { documentsContext, fail, isUuid, json } from "@/lib/documents-api";

type Params = { params: Promise<{ id: string }> };

/** T186: a document's state (the browser polls it while an upload finishes). Another person's id is a 404, like a missing one. */
export async function GET(_request: Request, { params }: Params) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const { id } = await params;
  const found = isUuid(id) ? await getDocument(context.db, context.userId, id) : null;
  return found ? json(found) : fail(404, "not_found");
}

/** T186: deletes a document and its objects for good. */
export async function DELETE(_request: Request, { params }: Params) {
  const context = await documentsContext();
  if (context instanceof Response) return context;
  const { id } = await params;
  if (!isUuid(id)) return fail(404, "not_found");
  try {
    const result = await deleteDocument(context.db, context.storage, context.userId, id);
    if (result === "in_use") return fail(409, "in_use");
    return result === "not_found" ? fail(404, "not_found") : json({ result }, result === "deleted" ? 200 : 202);
  } catch {
    return fail(502, "storage_failed");
  }
}
