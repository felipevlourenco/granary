import { requireUser, type UserId } from "./auth";
import { type Db, getDb } from "./db/client";
import { type DocumentLimits, documentLimits, documentsEnabled } from "./domain/documents";
import { getStorage } from "./storage";
import type { ObjectStorage } from "./storage/types";

const NO_STORE = { "Cache-Control": "no-store" };

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
export const fail = (status: number, error: string) => json({ error }, status);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

export type DocumentsContext = { db: Db; storage: ObjectStorage; userId: UserId; limits: DocumentLimits };

/** The desktop listener authenticates the capability and validates origin before dispatch. */
export async function documentsContext(): Promise<DocumentsContext | Response> {
  if (!documentsEnabled()) return fail(404, "not_found");
  const db = getDb();
  const storage = getStorage();
  if (!db || !storage) return fail(503, "storage_unavailable");
  const userId = await requireUser();
  return { db, storage, userId, limits: documentLimits() };
}
