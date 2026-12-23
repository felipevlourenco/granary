import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, test } from "vitest";
import { openLocalProfile, restoreLocalProfile } from "../desktop/db-runtime";
import type { UserId } from "../lib/auth";
import * as schema from "../lib/db/schema";
import { getAccountBalances } from "../lib/domain/balances";
import { documentLimits, readDocument } from "../lib/domain/documents";
import { getInvoice } from "../lib/domain/invoices";
import { readArchive, writeArchive } from "../lib/snapshot/archive";
import { exportGranaflowTransfer } from "../lib/snapshot/granaflow";
import { manifestSchema } from "../lib/snapshot/profile";

test("Granaflow transfers one scoped web ledger and verifies finance parity before publication", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-transfer-"));
  const oldMigrations = join(root, "web-migrations");
  const source = await PGlite.create();
  const db = drizzle(source, { schema });
  const owner = "synthetic-amber" as UserId;
  const pdf = Buffer.from("%PDF-1.7\nSynthetic transfer document\nstartxref\n9\n%%EOF\n");
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const ready = [
    { id: randomUUID(), key: randomUUID(), invoice: 51, name: "linked.pdf" },
    { id: randomUUID(), key: randomUUID(), invoice: null, name: "detached.pdf" },
  ];
  const foreignKey = randomUUID();
  const files = new Map<string, Buffer>(ready.map((item) => [item.key, pdf]));
  const archive = join(root, "synthetic.granarybackup");
  const target = { id: randomUUID(), name: "Amber transfer", kind: "local" } as const;
  const second = { id: randomUUID(), name: "Second dataset", kind: "local" } as const;
  const open = (profile: typeof target | typeof second) => openLocalProfile(join(root, profile.id, "db"), resolve("drizzle"), profile);
  let profile: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await mkdir(join(oldMigrations, "meta"), { recursive: true });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
    journal.entries = journal.entries.filter(({ idx }) => idx <= 31);
    await writeFile(join(oldMigrations, "meta", "_journal.json"), JSON.stringify(journal));
    for (const { tag } of journal.entries) await copyFile(`drizzle/${tag}.sql`, join(oldMigrations, `${tag}.sql`));
    await migrate(db, { migrationsFolder: oldMigrations });
    await source.exec(await readFile("tests/fixtures/granaflow-transfer.sql", "utf8"));
    for (const item of ready) {
      await source.query("INSERT INTO documents (id, user_id, storage_key, filename, byte_size, sha256, state, invoice_id) VALUES ($1, $2, $3, $4, $5, $6, 'ready', $7)",
        [item.id, owner, item.key, item.name, pdf.length, sha256, item.invoice]);
    }
    await source.query("INSERT INTO documents (user_id, storage_key, filename, byte_size, sha256, state) VALUES ($1, $2, 'excluded.pdf', $3, $4, 'ready'), ($5, $6, 'pending.pdf', $3, $4, 'pending')",
      ["synthetic-blue", foreignKey, pdf.length, sha256, owner, randomUUID()]);

    const readPdf = async (key: string) => {
      expect(key).not.toBe(foreignKey);
      return files.get(key) ?? null;
    };
    const report = await exportGranaflowTransfer(db, owner, "fixture-west", archive, readPdf);
    expect(report).toMatchObject({ records: { accounts: 5, transactions: 4, card_bills: 2, bill_items: 2, investment_values: 2 }, pdfs: 2, excludedDocuments: { pending: 1 } });
    const bytes = await readFile(archive);
    for (const excluded of [owner, "synthetic-blue", "fixture-session-excluded", "Blue private transaction", foreignKey, ...ready.map((item) => item.key)]) {
      expect(bytes.includes(Buffer.from(excluded))).toBe(false);
    }
    const otherArchive = join(root, "second.granarybackup");
    // The second export has the new web schema. The first came from the previous web schema.
    await source.exec(await readFile("drizzle/0034_category_paid_once.sql", "utf8"));
    await source.query("UPDATE categories SET paid_once = true WHERE user_id = $1 AND kind = 'expense'", [owner]);
    await exportGranaflowTransfer(db, owner, "fixture-east", otherArchive, readPdf);
    await expect(exportGranaflowTransfer(db, owner, "fixture-west", join(root, "missing.granarybackup"), async () => null))
      .rejects.toThrow("PDF is missing or damaged");

    const mismatch = join(root, "mismatch.granarybackup");
    await readArchive(archive, (value) => manifestSchema.parse(value), async (manifest, read) => {
      manifest.transfer!.months[0].balances = "0".repeat(64);
      await writeArchive(mismatch, manifest, read);
    });
    const rejected = join(root, "rejected");
    await mkdir(rejected);
    await expect(restoreLocalProfile(join(rejected, "db"), resolve("drizzle"), target, mismatch))
      .rejects.toThrow("Transfer balances differ for 2026-01");

    await mkdir(join(root, target.id));
    const verified = await restoreLocalProfile(join(root, target.id, "db"), resolve("drizzle"), target, archive);
    expect(verified).toMatchObject({ dataset: "fixture-west", pdfs: 2, records: { transactions: 4 } });
    expect(JSON.parse(await readFile(join(root, target.id, "transfer.json"), "utf8"))).toEqual(verified);
    profile = await open(target);
    expect((await profile.db.select({ paidOnce: schema.categories.paidOnce }).from(schema.categories))
      .every(({ paidOnce }) => !paidOnce)).toBe(true);
    const january = await getAccountBalances(profile.db, profile.userId, new Date(2026, 0, 31));
    expect(january.map(({ cents, currency }) => [cents, currency])).toEqual([[83800, "EUR"], [92400, "BRL"], [-4000, "EUR"], [0, "USD"], [0, "EUR"]]);
    const [paidBill] = await profile.db.select().from(schema.cardBills).where(eq(schema.cardBills.id, 41));
    expect(paidBill.paidBy).toBe(14);
    expect(await getInvoice(profile.db, profile.userId, 51, "2026-02-08")).toMatchObject({ outstandingCents: 2000, allocatedCents: 1200, documentCount: 1 });
    const imported = await profile.db.select().from(schema.transactions).orderBy(asc(schema.transactions.displayOrder));
    expect(imported.map(({ id, displayOrder, sourceKey }) => [id, displayOrder, sourceKey]))
      .toEqual([[11, 11, "11"], [12, 12, "12"], [13, 13, "13"], [14, 14, "14"]]);
    expect(imported.every(({ sourceNamespace }) => sourceNamespace?.startsWith("fixture-west:"))).toBe(true);
    for (const item of ready) {
      expect(await readDocument(profile.db, profile.storage, profile.userId, item.id, documentLimits()))
        .toEqual({ filename: item.name, bytes: pdf });
    }
    await profile.close();

    await mkdir(join(root, second.id));
    await restoreLocalProfile(join(root, second.id, "db"), resolve("drizzle"), second, otherArchive);
    profile = await open(second);
    const [copy] = await profile.db.select().from(schema.transactions).where(eq(schema.transactions.id, 11));
    expect(copy.sourceNamespace).toMatch(/^fixture-east:/);
    expect(copy.userId).toBe(second.id);
    const expenses = await profile.db.select({ paidOnce: schema.categories.paidOnce }).from(schema.categories)
      .where(eq(schema.categories.kind, "expense"));
    expect(expenses[0]?.paidOnce).toBe(true);
  } finally {
    await profile?.close();
    await source.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
