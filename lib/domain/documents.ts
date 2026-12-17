import { createHash, randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { documents } from "../db/schema";
import { type ObjectStorage, PENDING, READY, type UploadAuthorization } from "../storage/types";
import { lockLedger } from "./closed-months";
import { type PdfRefusal, pdfRefusal } from "./pdf-check";
import { ownedBy } from "./scope";

// T186: private PDF documents. The state machine: pending -> validating -> ready | rejected; any of pending, validating,
// ready, rejected -> deleting -> (row gone). `scanning` sits between validating and ready for a future scanner.

export interface DocumentLimits {
  maxFileBytes: number; // per file
  quotaBytes: number; // per person, over everything that holds storage
  maxPending: number; // uploads started and not finished at once
  maxPerHour: number; // uploads started in the last hour
  pendingMinutes: number; // how long an upload has to finish
}

const MiB = 1024 * 1024;

/** Local document limits apply to all profiles. */
export const documentLimits = (): DocumentLimits => ({
  maxFileBytes: 10 * MiB, quotaBytes: 200 * MiB, maxPending: 10, maxPerHour: 60, pendingMinutes: 15,
});

export const documentsEnabled = () => Boolean(globalThis.granaryLocalProfile?.storage);

const HOLDS_STORAGE = ["pending", "validating", "scanning", "ready", "deleting"] as const;
const minutes = (n: number) => n * 60_000;

/** A filename safe to show and to put in a header: no path, no control characters, no quotes, 200 characters at most, ending .pdf. */
export function cleanFilename(raw: string): string | null {
  const name = raw.replace(/[\\/]+/g, "/").split("/").pop()!.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim();
  if (!name || name.length > 200 || !/\.pdf$/i.test(name)) return null;
  return name;
}

export type InitRefusal = "invalid_filename" | "invalid_size" | "too_large" | "invalid_checksum" | "quota" | "too_many_pending" | "rate_limited" | "not_available";
export type Initiated =
  | { ok: true; id: string; state: "pending"; expiresAt: Date; upload: UploadAuthorization }
  | { ok: true; id: string; state: "ready" }
  | { ok: false; reason: InitRefusal };

export interface InitInput {
  filename: string;
  size: number;
  sha256: string; // hex
  clientRef?: string; // the browser's retry key (a uuid it keeps for this file)
}

/**
 * Starts an upload: validates what the browser says about the file, reserves its bytes against the person's quota in the
 * same transaction that inserts the row (under the ledger lock, so two starts cannot both fit in the last space), then
 * returns a profile-scoped PUT route. The same `clientRef` gives back the same document.
 */
export async function initUpload(db: Db, userId: UserId, input: InitInput, limits: DocumentLimits, now = new Date()): Promise<Initiated> {
  const filename = cleanFilename(String(input.filename ?? ""));
  if (!filename) return { ok: false, reason: "invalid_filename" };
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return { ok: false, reason: "invalid_size" };
  if (input.size > limits.maxFileBytes) return { ok: false, reason: "too_large" };
  if (!/^[0-9a-f]{64}$/.test(String(input.sha256))) return { ok: false, reason: "invalid_checksum" };
  const clientRef = input.clientRef && /^[0-9a-f-]{8,64}$/i.test(input.clientRef) ? input.clientRef.toLowerCase() : null;

  const made = await db.transaction(async (tx): Promise<{ row: typeof documents.$inferSelect } | InitRefusal> => {
    await lockLedger(tx, userId);
    if (clientRef) {
      const [same] = await tx.select().from(documents).where(and(ownedBy(documents.userId, userId), eq(documents.clientRef, clientRef)));
      if (same) {
        const matching = same.sha256 === input.sha256 && same.byteSize === input.size;
        return matching && (same.state === "ready" || ((same.state === "pending" || same.state === "validating") && same.expiresAt && same.expiresAt > now))
          ? { row: same } : "not_available";
      }
    }
    const mine = ownedBy(documents.userId, userId);
    const [{ pending }] = await tx.select({ pending: count() }).from(documents).where(and(mine, inArray(documents.state, ["pending", "validating"])));
    if (pending >= limits.maxPending) return "too_many_pending";
    const [{ recent }] = await tx.select({ recent: count() }).from(documents).where(and(mine, sql`${documents.createdAt} > ${new Date(now.getTime() - minutes(60))}`));
    if (recent >= limits.maxPerHour) return "rate_limited";
    const [{ used }] = await tx.select({ used: sql<number>`coalesce(sum(${documents.byteSize}), 0)::bigint` }).from(documents).where(and(mine, inArray(documents.state, [...HOLDS_STORAGE])));
    if (Number(used) + input.size > limits.quotaBytes) return "quota";
    const [row] = await tx
      .insert(documents)
      .values({ userId, storageKey: randomUUID(), clientRef, filename, byteSize: input.size, sha256: input.sha256, state: "pending", expiresAt: new Date(now.getTime() + minutes(limits.pendingMinutes)), createdAt: now, updatedAt: now })
      .returning();
    return { row };
  });
  if (typeof made === "string") return { ok: false, reason: made };

  const { row } = made;
  if (row.state === "ready") return { ok: true, id: row.id, state: "ready" };
  return {
    ok: true, id: row.id, state: "pending", expiresAt: row.expiresAt!,
    upload: { method: "PUT", url: `/api/documents/${row.id}/pending`, headers: { "Content-Type": "application/pdf" } },
  };
}

/** Read exactly the reserved bytes. The local HTTP listener also caps the request size. */
export async function receiveUpload(db: Db, storage: ObjectStorage, userId: UserId, id: string, request: Request, limits: DocumentLimits) {
  const scope = and(eq(documents.id, id), ownedBy(documents.userId, userId));
  const [reservation] = await db.select().from(documents).where(scope);
  if (!reservation || !["pending", "validating"].includes(reservation.state) || !reservation.expiresAt) return "not_found";
  if (reservation.expiresAt <= new Date()) return "expired";
  const size = request.headers.get("content-length");
  if (!request.body || !size || !/^\d+$/.test(size) || Number(size) !== reservation.byteSize || reservation.byteSize > limits.maxFileBytes) return "size";
  const bytes = new Uint8Array(reservation.byteSize);
  const hash = createHash("sha256");
  const reader = request.body.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) {
        await reader.cancel();
        return "size";
      }
      hash.update(value);
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally { reader.releaseLock(); }
  if (offset !== bytes.length) return "size";
  if (hash.digest("hex") !== reservation.sha256) return "checksum";
  return storage.exclusive(async () => {
    const [current] = await db.select().from(documents).where(scope);
    if (!current || !["pending", "validating"].includes(current.state)) return "not_found";
    if (!current.expiresAt || current.expiresAt <= new Date()) return "expired";
    await storage.put(PENDING + current.storageKey, bytes);
    return "stored";
  });
}

export type Completed =
  | { ok: true; state: "ready" }
  | { ok: false; reason: "not_found" | "not_uploaded" | "expired" }
  | { ok: false; reason: "rejected"; why: PdfRefusal };

/** Moves a document to rejected and removes its bytes: nothing refused is kept, and its quota is free again. */
async function reject(db: Db, storage: ObjectStorage, row: typeof documents.$inferSelect, why: string, now: Date) {
  await db.update(documents).set({ state: "rejected", rejectReason: why, expiresAt: null, updatedAt: now }).where(eq(documents.id, row.id));
  await storage.delete(PENDING + row.storageKey).catch(() => undefined); // a failure here leaves an orphan the sweep removes
}

/**
 * Finishes an upload. Idempotent: ready stays ready, rejected stays rejected. The bytes are read from the pending object,
 * checked, and the checked bytes themselves are written to ready/, so nothing the browser sends after the check can reach
 * a served object. A storage failure throws and leaves the document validating: the browser retries, or the sweep expires it.
 */
export async function completeUpload(db: Db, storage: ObjectStorage, userId: UserId, id: string, limits: DocumentLimits, now = new Date()): Promise<Completed> {
  return storage.exclusive(() => validateUpload(db, storage, userId, id, limits, now));
}

async function validateUpload(db: Db, storage: ObjectStorage, userId: UserId, id: string, limits: DocumentLimits, now: Date): Promise<Completed> {
  const [row] = await db.select().from(documents).where(and(eq(documents.id, id), ownedBy(documents.userId, userId)));
  if (!row || row.state === "deleting") return { ok: false, reason: "not_found" };
  if (row.state === "ready") return { ok: true, state: "ready" };
  if (row.state === "rejected") return { ok: false, reason: "rejected", why: (row.rejectReason ?? "not_pdf") as PdfRefusal };
  if (row.expiresAt && row.expiresAt <= now) return { ok: false, reason: "expired" };

  const claimed = await db
    .update(documents)
    .set({ state: "validating", updatedAt: now })
    .where(and(eq(documents.id, id), inArray(documents.state, ["pending", "validating"])))
    .returning({ id: documents.id });
  if (!claimed.length) return { ok: false, reason: "not_found" };

  const stored = await storage.inspect(PENDING + row.storageKey);
  if (!stored) return { ok: false, reason: "not_uploaded" };
  if (stored.size !== row.byteSize || stored.size > limits.maxFileBytes) {
    await reject(db, storage, row, "size", now);
    return { ok: false, reason: "rejected", why: "size" };
  }
  const bytes = await storage.read(PENDING + row.storageKey, limits.maxFileBytes);
  if (!bytes) return { ok: false, reason: "not_uploaded" };
  const why = pdfRefusal(bytes, { size: row.byteSize, sha256: row.sha256 });
  if (why) {
    await reject(db, storage, row, why, now);
    return { ok: false, reason: "rejected", why };
  }
  await storage.put(READY + row.storageKey, bytes);
  await db.update(documents).set({ state: "ready", expiresAt: null, updatedAt: now }).where(and(eq(documents.id, id), eq(documents.state, "validating")));
  await storage.delete(PENDING + row.storageKey).catch(() => undefined);
  return { ok: true, state: "ready" };
}

export interface DocumentSummary {
  id: string;
  filename: string;
  byteSize: number;
  state: (typeof documents.$inferSelect)["state"];
  rejectReason: string | null;
  createdAt: Date;
}

/** One of this person's documents, never another's. */
export async function getDocument(db: Db, userId: UserId, id: string): Promise<DocumentSummary | null> {
  const [row] = await db
    .select({ id: documents.id, filename: documents.filename, byteSize: documents.byteSize, state: documents.state, rejectReason: documents.rejectReason, createdAt: documents.createdAt })
    .from(documents)
    .where(and(eq(documents.id, id), ownedBy(documents.userId, userId)));
  return row ?? null;
}

/** The bytes of a ready document of this person (checked on every request), or null. */
export async function readDocument(db: Db, storage: ObjectStorage, userId: UserId, id: string, limits: DocumentLimits): Promise<{ filename: string; bytes: Uint8Array } | null> {
  const [row] = await db.select().from(documents).where(and(eq(documents.id, id), ownedBy(documents.userId, userId), eq(documents.state, "ready")));
  if (!row) return null;
  const bytes = await storage.read(READY + row.storageKey, limits.maxFileBytes);
  return bytes && !pdfRefusal(bytes, { size: row.byteSize, sha256: row.sha256 }) ? { filename: row.filename, bytes } : null;
}

/** Removes one document's objects, then its row. A storage failure leaves it `deleting` for the sweep to retry. */
async function destroy(db: Db, storage: ObjectStorage, row: typeof documents.$inferSelect): Promise<boolean> {
  try {
    await storage.delete(PENDING + row.storageKey);
    await storage.delete(READY + row.storageKey);
  } catch {
    return false;
  }
  await db.delete(documents).where(and(eq(documents.id, row.id), eq(documents.state, "deleting")));
  return true;
}

export type Deleted = "deleted" | "pending_retry" | "not_found" | "in_use";

/**
 * Deletes a document of this person for good; a failing storage retries in the sweep.
 * T187: one on an invoice is refused (`in_use`): take it off the invoice first (detachDocument), so none goes in silence.
 */
export async function deleteDocument(db: Db, storage: ObjectStorage, userId: UserId, id: string, now = new Date()): Promise<Deleted> {
  return storage.exclusive(() => removeDocument(db, storage, userId, id, now));
}

async function removeDocument(db: Db, storage: ObjectStorage, userId: UserId, id: string, now: Date): Promise<Deleted> {
  const mine = and(eq(documents.id, id), ownedBy(documents.userId, userId));
  const [marked] = await db.update(documents).set({ state: "deleting", updatedAt: now }).where(and(mine, isNull(documents.invoiceId))).returning();
  if (!marked) return (await db.select({ id: documents.id }).from(documents).where(mine)).length ? "in_use" : "not_found";
  return (await destroy(db, storage, marked)) ? "deleted" : "pending_retry";
}

export interface SweepReport {
  expired: number; // abandoned uploads sent to deletion
  deleted: number; // documents whose objects and row are gone
  deletionRetries: number; // still `deleting`: storage failed
  rejectedForgotten: number;
  missing: number; // ready rows whose object is gone (a restore or an outage): marked rejected, for a person to look at
  orphans: number; // objects with no row, removed
}

const ORPHAN_GRACE = minutes(60); // an object newer than this may belong to a row not yet committed
const REJECTED_KEPT = 7 * 24 * minutes(60);

/**
 * Reconciles the table with storage; safe to run any time, in parallel, or twice. Never touches an upload whose time has
 * not run out, nor a ready document, nor one on an invoice (T187).
 */
export async function sweepDocuments(db: Db, storage: ObjectStorage, now = new Date()): Promise<SweepReport> {
  return storage.exclusive(() => reconcile(db, storage, now));
}

async function reconcile(db: Db, storage: ObjectStorage, now: Date): Promise<SweepReport> {
  await storage.removeStagingBefore(now.getTime() - ORPHAN_GRACE);
  const report: SweepReport = { expired: 0, deleted: 0, deletionRetries: 0, rejectedForgotten: 0, missing: 0, orphans: 0 };

  const expired = await db.update(documents).set({ state: "deleting", updatedAt: now }).where(and(inArray(documents.state, ["pending", "validating", "scanning"]), lt(documents.expiresAt, now))).returning({ id: documents.id });
  report.expired = expired.length;

  const forgotten = await db.delete(documents).where(and(eq(documents.state, "rejected"), isNull(documents.invoiceId), lt(documents.updatedAt, new Date(now.getTime() - REJECTED_KEPT)))).returning({ id: documents.id });
  report.rejectedForgotten = forgotten.length;

  for (const row of await db.select().from(documents).where(eq(documents.state, "deleting"))) {
    if (await destroy(db, storage, row)) report.deleted++;
    else report.deletionRetries++;
  }

  for (const row of await db.select().from(documents).where(eq(documents.state, "ready"))) {
    if (!(await storage.inspect(READY + row.storageKey))) {
      await db.update(documents).set({ state: "rejected", rejectReason: "object_missing", updatedAt: now }).where(and(eq(documents.id, row.id), eq(documents.state, "ready")));
      report.missing++;
    }
  }

  const known = new Map((await db.select({ key: documents.storageKey, state: documents.state }).from(documents)).map((row) => [row.key, row.state]));
  for (const prefix of [PENDING, READY] as const) {
    for (const object of await storage.list(prefix)) {
      const state = known.get(object.key.slice(prefix.length));
      const expected = prefix === PENDING ? state && ["pending", "validating", "scanning", "deleting"].includes(state)
        : state && ["ready", "validating", "scanning", "deleting"].includes(state);
      if (expected || now.getTime() - object.lastModified.getTime() < ORPHAN_GRACE) continue;
      await storage.delete(object.key);
      report.orphans++;
    }
  }
  return report;
}
