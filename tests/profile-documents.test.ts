import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { openLocalProfile } from "../desktop/db-runtime";
import { completeUpload, deleteDocument, documentLimits, getDocument, initUpload, readDocument, receiveUpload } from "../lib/domain/documents";
import { getReminders, markReminderRead } from "../lib/domain/invoice-reminders";
import { attachDocument, createInvoice, linkTransaction, localIsoDate } from "../lib/domain/invoices";
import { attachDocumentToTransaction, getTransactionDocuments } from "../lib/domain/transaction-documents";
import { getMonthTransactions } from "../lib/domain/transactions";

test("PDF bytes, links, and reminder reads persist in the active profile", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-documents-"));
  const first = { id: randomUUID(), name: "First demo", kind: "demo" } as const;
  const second = { id: randomUUID(), name: "Second demo", kind: "demo" } as const;
  const date = new Date();
  const due = localIsoDate(date);
  const january = new Date(date.getFullYear(), 0, 15);
  const open = (profile: typeof first | typeof second) => openLocalProfile(join(root, profile.id, "db"), resolve("drizzle"), profile, undefined, january);
  const bytes = Buffer.from("%PDF-1.7\nSynthetic fixture\nstartxref\n9\n%%EOF\n");
  const input = {
    filename: "demo.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    clientRef: randomUUID(),
  };
  const upload = (body: Buffer) => new Request("http://127.0.0.1/pending", {
    method: "PUT",
    headers: { "content-length": String(body.length), "content-type": "application/pdf" },
    body: new Uint8Array(body),
  });
  const limits = documentLimits();
  let active: Awaited<ReturnType<typeof open>> | undefined;
  try {
    active = await open(first);
    const { db, storage, userId } = active;
    const pending = await initUpload(db, userId, input, limits);
    if (!pending.ok || pending.state !== "pending") throw new Error("Missing reservation");
    expect(await completeUpload(db, storage, userId, pending.id, limits)).toEqual({ ok: false, reason: "not_uploaded" });
    expect(await receiveUpload(db, storage, userId, pending.id, upload(Buffer.alloc(bytes.length)), limits)).toBe("checksum");
    expect(await receiveUpload(db, storage, userId, pending.id, upload(bytes), limits)).toBe("stored");
    expect(await readDocument(db, storage, userId, pending.id, limits)).toBeNull();
    expect(await completeUpload(db, storage, userId, pending.id, limits)).toEqual({ ok: true, state: "ready" });
    expect(await initUpload(db, userId, input, limits)).toEqual({ ok: true, state: "ready", id: pending.id });
    expect(await storage.list("pending/")).toEqual([]);
    const [ready] = await storage.list("ready/");
    const path = join(root, first.id, "documents", ready.key);
    expect(await readFile(path)).toEqual(bytes);
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);

    const transactions = await getMonthTransactions(db, userId, january.getFullYear(), "jan");
    const payment = transactions.find((row) => row.description === "Mercado da semana")!;
    expect(await attachDocumentToTransaction(db, userId, payment.id, pending.id)).toEqual({ ok: true });
    const invoice = await createInvoice(db, userId, { kind: "invoice", title: "First demo bill", dueDate: due, expectedCents: 3200, reminderOffsets: [0] });
    if (!invoice.ok) throw new Error("Missing invoice");
    expect(await attachDocument(db, userId, invoice.id, pending.id)).toEqual({ ok: false, error: "documentAttached" });
    expect((await getReminders(db, userId, due)).unread).toBe(1);
    expect(await markReminderRead(db, userId, invoice.id, due, due)).toEqual({ ok: true });
    const stale = await initUpload(db, userId, { ...input, clientRef: randomUUID() }, limits, new Date(date.getTime() - 3_600_000));
    if (!stale.ok) throw new Error("Missing stale reservation");
    const interrupted = await initUpload(db, userId, { ...input, clientRef: randomUUID() }, limits);
    if (!interrupted.ok) throw new Error("Missing second reservation");
    expect(await receiveUpload(db, storage, userId, interrupted.id, upload(bytes), limits)).toBe("stored");
    expect(await completeUpload(db, storage, userId, interrupted.id, limits)).toEqual({ ok: true, state: "ready" });
    const lost = (await storage.list("ready/")).find((entry) => entry.key !== ready.key)!;
    await rm(join(root, first.id, "documents", lost.key));
    await active.close();

    active = await open(second);
    expect(await readDocument(active.db, active.storage, active.userId, pending.id, limits)).toBeNull();
    expect(await active.storage.list("ready/")).toEqual([]);
    expect(await getTransactionDocuments(active.db, active.userId, [payment.id])).toEqual(new Map());
    expect(await getReminders(active.db, active.userId, due)).toEqual({ items: [], unread: 0 });
    expect(await markReminderRead(active.db, active.userId, invoice.id, due, due)).toMatchObject({ ok: false });
    expect(await createInvoice(active.db, active.userId, { kind: "receipt", title: "Second demo receipt" })).toMatchObject({ ok: true });
    const secondInvoice = await createInvoice(active.db, active.userId, { kind: "invoice", title: "Second demo bill", dueDate: due, expectedCents: 3200, reminderOffsets: [0] });
    expect(secondInvoice).toEqual({ ok: true, id: invoice.id });
    expect(await getReminders(active.db, active.userId, due)).toMatchObject({ items: [{ title: "Second demo bill", read: false }], unread: 1 });
    await active.close();

    active = await open(first);
    expect(await getDocument(active.db, active.userId, interrupted.id)).toMatchObject({ state: "rejected", rejectReason: "object_missing" });
    expect(await readDocument(active.db, active.storage, active.userId, interrupted.id, limits)).toBeNull();
    expect(await getDocument(active.db, active.userId, stale.id)).toBeNull();
    expect(await readDocument(active.db, active.storage, active.userId, pending.id, limits)).toEqual({ filename: input.filename, bytes });
    expect((await getTransactionDocuments(active.db, active.userId, [payment.id])).get(payment.id)).toHaveLength(1);
    expect(await getReminders(active.db, active.userId, due)).toMatchObject({ items: [{ invoiceId: invoice.id, read: true }], unread: 0 });
    expect(await linkTransaction(active.db, active.userId, invoice.id, payment.id, 1200)).toEqual({ ok: true });
    expect(await getReminders(active.db, active.userId, due)).toMatchObject({ items: [{ outstandingCents: 2000, read: true }] });
    expect(await linkTransaction(active.db, active.userId, invoice.id, payment.id, 3200)).toEqual({ ok: true });
    expect(await getReminders(active.db, active.userId, due)).toEqual({ items: [], unread: 0 });
    expect(await deleteDocument(active.db, active.storage, active.userId, pending.id)).toBe("in_use");
  } finally {
    await active?.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
