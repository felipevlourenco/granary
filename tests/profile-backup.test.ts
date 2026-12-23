import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { openLocalProfile, restoreLocalProfile } from "../desktop/db-runtime";
import { authUsers, categories, transactions } from "../lib/db/schema";
import { setPaidOnce } from "../lib/domain/categories";
import { completeUpload, documentLimits, initUpload, readDocument, receiveUpload } from "../lib/domain/documents";
import { getReminders, markReminderRead } from "../lib/domain/invoice-reminders";
import { attachDocument, createInvoice, linkTransaction, localIsoDate } from "../lib/domain/invoices";
import { getTransactionDocuments } from "../lib/domain/transaction-documents";
import { readArchive, writeArchive } from "../lib/snapshot/archive";
import { manifestSchema, specs } from "../lib/snapshot/profile";

test("a local backup restores ledger IDs, reminders, and PDF bytes under a fresh profile only", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-backup-"));
  const first = { id: randomUUID(), name: "Original", kind: "demo" } as const;
  const second = { id: randomUUID(), name: "Independent", kind: "demo" } as const;
  const restored = { id: randomUUID(), name: "Restored copy", kind: "local" } as const;
  const migrations = resolve("drizzle");
  const now = new Date(2030, 0, 21);
  const due = localIsoDate(now);
  const backup = join(root, "profile.granarybackup");
  const pdf = Buffer.from("%PDF-1.7\nSynthetic fixture\nstartxref\n9\n%%EOF\n");
  const limits = documentLimits();
  const dataDir = ({ id }: { id: string }) => join(root, id, "db");
  const openProfile = (profile: typeof first | typeof second | typeof restored) => openLocalProfile(dataDir(profile), migrations, profile, undefined, now);
  let profile: Awaited<ReturnType<typeof openProfile>> | undefined;
  try {
    profile = await openProfile(first);
    const { db, storage, userId } = profile;
    await db.update(authUsers).set({ language: "pt-BR", budgetFolded: ["Moradia"] }).where(eq(authUsers.id, userId));
    const [transaction] = await db.select().from(transactions).where(eq(transactions.description, "Mercado da semana")).orderBy(transactions.id).limit(1);
    await setPaidOnce(db, userId, transaction.categoryId, true);
    await db.update(transactions).set({ description: "Private before backup" }).where(eq(transactions.id, transaction.id));
    const invoice = await createInvoice(db, userId, { kind: "invoice", title: "Original invoice", dueDate: due, expectedCents: 3200, reminderOffsets: [0] });
    if (!invoice.ok) throw new Error("Missing invoice");
    expect(await linkTransaction(db, userId, invoice.id, transaction.id, 1200)).toEqual({ ok: true });
    expect(await markReminderRead(db, userId, invoice.id, due, due)).toEqual({ ok: true });
    const data = { filename: "demo.pdf", size: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex") };
    const upload = await initUpload(db, userId, data, limits);
    if (!upload.ok) throw new Error("Missing document");
    await receiveUpload(db, storage, userId, upload.id, new Request("http://127.0.0.1/pending", {
      method: "PUT", headers: { "content-length": String(pdf.length) }, body: new Uint8Array(pdf),
    }), limits);
    expect(await completeUpload(db, storage, userId, upload.id, limits)).toEqual({ ok: true, state: "ready" });
    expect(await attachDocument(db, userId, invoice.id, upload.id)).toEqual({ ok: true });
    // Incomplete uploads are transient and stay in the original profile.
    expect(await initUpload(db, userId, data, limits)).toMatchObject({ ok: true, state: "pending" });
    await profile.backup(backup);
    const legacy = join(root, "legacy.granarybackup");
    // Drop the field using the original archive projection and its schema fingerprint.
    const legacySpecs = specs.map((spec) => spec.name === "categories"
      ? { ...spec, columns: spec.columns.filter((name) => name !== "paid_once") }
      : spec);
    await readArchive(backup, (manifest) => manifestSchema.parse(manifest), async (manifest, readPdf) => {
      const schema = createHash("sha256").update(JSON.stringify(legacySpecs)).digest("hex");
      const table = manifest.tables[legacySpecs.findIndex((spec) => spec.name === "categories")];
      table.rows = table.rows.replace(/, "paid_once": (true|false)/g, "");
      await writeArchive(legacy, { ...manifest, schema }, readPdf);
    });
    expect((await stat(backup)).mode & 0o777).toBe(0o600);
    const saved = await readFile(backup);
    expect(saved.includes(Buffer.from(userId))).toBe(false);
    const [object] = await storage.list("ready/");
    await storage.delete(object.key);
    await expect(profile.backup(backup)).rejects.toThrow("PDF is missing or damaged");
    expect(await readFile(backup)).toEqual(saved);
    await storage.put(object.key, pdf);
    await db.update(transactions).set({ description: "Original since backup" }).where(eq(transactions.id, transaction.id));
    await profile.close();

    profile = await openProfile(second);
    await profile.db.update(transactions).set({ description: "Independent edit" }).where(eq(transactions.id, transaction.id));
    const rejected = join(root, "rejected");
    await mkdir(rejected);
    const damaged = join(root, "damaged.granarybackup");
    await copyFile(backup, damaged);
    const handle = await open(damaged, "r+");
    try {
      await handle.write(Buffer.from([0]), 0, 1, (await handle.stat()).size - 1);
    } finally { await handle.close(); }
    await expect(restoreLocalProfile(join(rejected, "db"), migrations, restored, damaged)).rejects.toThrow("PDF is missing or damaged");

    const wrongFormat = join(root, "wrong-version.granarybackup");
    await writeFile(wrongFormat, Buffer.alloc(100));
    const unsupported = join(root, "unsupported");
    await mkdir(unsupported);
    await expect(restoreLocalProfile(join(unsupported, "db"), migrations, restored, wrongFormat)).rejects.toThrow("Unsupported backup version");

    await mkdir(join(root, restored.id));
    await restoreLocalProfile(dataDir(restored), migrations, restored, backup);
    const legacyDir = join(root, "legacy", "db");
    await mkdir(join(root, "legacy"));
    await restoreLocalProfile(legacyDir, migrations, restored, legacy);
    expect(await readDocument(profile.db, profile.storage, profile.userId, upload.id, limits)).toBeNull();
    expect((await profile.db.select().from(transactions).where(eq(transactions.id, transaction.id)))[0].description).toBe("Independent edit");
    expect(await getReminders(profile.db, profile.userId, due)).toEqual({ items: [], unread: 0 });
    await profile.close();

    profile = await openLocalProfile(legacyDir, migrations, restored);
    expect((await profile.db.select().from(categories).where(eq(categories.id, transaction.categoryId)))[0]?.paidOnce).toBe(false);
    await profile.close();

    profile = await openProfile(restored);
    expect((await profile.db.select().from(categories).where(eq(categories.id, transaction.categoryId)))[0]?.paidOnce).toBe(true);
    expect((await profile.db.select().from(authUsers))[0]).toMatchObject({ id: restored.id, name: "Restored copy", language: "pt-BR", budgetFolded: ["Moradia"] });
    expect((await profile.db.select().from(transactions).where(eq(transactions.id, transaction.id)))[0]).toMatchObject({
      description: "Private before backup", displayOrder: transaction.displayOrder, userId: restored.id,
    });
    expect(await readDocument(profile.db, profile.storage, profile.userId, upload.id, limits)).toEqual({ filename: data.filename, bytes: pdf });
    expect((await getTransactionDocuments(profile.db, profile.userId, [transaction.id])).get(transaction.id)).toHaveLength(1);
    expect(await getReminders(profile.db, profile.userId, due)).toMatchObject({ items: [{ invoiceId: invoice.id, read: true, outstandingCents: 2000 }], unread: 0 });
    const [added] = await profile.db.insert(transactions).values({
      userId: restored.id, date: due, description: "New after restore", categoryId: transaction.categoryId,
      paymentMethodCode: transaction.paymentMethodCode, amountCents: 500,
    }).returning();
    expect(added.id).toBeGreaterThan(transaction.id);
    await profile.close();

    profile = await openProfile(first);
    expect((await profile.db.select().from(transactions).where(eq(transactions.id, transaction.id)))[0].description).toBe("Original since backup");
    expect(await readDocument(profile.db, profile.storage, profile.userId, upload.id, limits)).toEqual({ filename: data.filename, bytes: pdf });
  } finally {
    await profile?.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
