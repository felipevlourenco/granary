import { createHash, randomUUID } from "node:crypto";
import { cp, mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { asc } from "drizzle-orm";
import { expect, test } from "vitest";
import { openLocalProfile, ProfileSchemaError, ProfileUpgradeError } from "../desktop/db-runtime";
import { loadRegistry, profileDirectory, saveRegistry } from "../desktop/profile-registry.cjs";
import { categories, transactions } from "../lib/db/schema";
import { completeUpload, documentLimits, initUpload, readDocument, receiveUpload } from "../lib/domain/documents";
import { attachDocumentToTransaction, getTransactionDocuments } from "../lib/domain/transaction-documents";

test("adopts the Phase 1 demo in place and preserves its within-day order", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-upgrade-"));
  const migrations = resolve("drizzle");
  const legacyMigrations = join(root, "legacy-migrations");
  const data = join(root, "profiles", "demo", "db");
  try {
    await cp(migrations, legacyMigrations, { recursive: true, filter: (path) => !/\/003[23]_/.test(path) });
    const journalFile = join(legacyMigrations, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalFile, "utf8"));
    journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx < 32);
    await writeFile(journalFile, JSON.stringify(journal));
    await mkdir(data, { recursive: true });
    const legacy = await PGlite.create({ dataDir: data, relaxedDurability: false });
    try {
      await migrate(drizzle(legacy), { migrationsFolder: legacyMigrations });
      await legacy.exec(`
        INSERT INTO auth_users (id, name, email) VALUES ('granary-demo', 'Granary Demo', 'demo@granary.invalid');
        INSERT INTO accounts (id, user_id, name, opening_date) VALUES (10, 'granary-demo', 'Old account', '2030-01-01');
        INSERT INTO payment_methods (code, user_id, name, from_account_id) VALUES ('DB', 'granary-demo', 'Debit', 10);
        INSERT INTO category_groups (id, user_id, name, sort_order) VALUES (10, 'granary-demo', 'Old group', 1);
        INSERT INTO categories (id, user_id, group_id, code, name, kind, sort_order)
          VALUES (10, 'granary-demo', 10, 'A1', 'Old category', 'expense', 1);
        INSERT INTO transactions (id, user_id, date, description, amount_cents, category_id, payment_method_code)
          VALUES (30, 'granary-demo', '2030-01-01', 'Last', 200, 10, 'DB'),
                 (5, 'granary-demo', '2030-01-01', 'First', 300, 10, 'DB');
      `);
    } finally {
      await legacy.close();
    }

    await rename(join(root, "profiles", "demo"), join(root, "profiles", ".demo.upgrade-original"));
    const registry = await loadRegistry(root);
    expect(registry.last).toBe("demo");
    const [profile] = registry.profiles;
    expect(profileDirectory(root, profile)).toBe(data);
    await saveRegistry(root, registry);
    expect(await loadRegistry(root)).toEqual(registry);

    const upgraded = await openLocalProfile(data, migrations, profile);
    try {
      const readOrder = () => upgraded.db.select({ description: transactions.description, order: transactions.displayOrder })
        .from(transactions).orderBy(asc(transactions.displayOrder));
      expect(await readOrder()).toEqual([{ description: "First", order: 5 }, { description: "Last", order: 30 }]);
      expect(await upgraded.db.select({ paidOnce: categories.paidOnce }).from(categories)).toEqual([{ paidOnce: false }]);
      await upgraded.db.insert(transactions).values({
        userId: upgraded.userId, date: "2030-01-01", description: "New", amountCents: 500,
        categoryId: 10, paymentMethodCode: "DB",
      });
      expect((await readOrder()).at(-1)).toEqual({ description: "New", order: 31 });
    } finally {
      await upgraded.close();
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);

test("recovers a failed schema upgrade with all synthetic records and PDF bytes intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-checkpoint-"));
  const migrations = resolve("drizzle");
  const profile = { id: randomUUID(), name: "Synthetic checkpoint", kind: "demo" } as const;
  const data = profileDirectory(root, profile);
  const profiles = join(root, "profiles");
  const staged = join(profiles, `.${profile.id}.upgrade`);
  const checkpoint = join(profiles, `.${profile.id}.pre-upgrade`);
  const limits = documentLimits();
  const pdf = Buffer.from("%PDF-1.7\nSynthetic upgrade receipt\nstartxref\n9\n%%EOF\n");
  let opened: Awaited<ReturnType<typeof openLocalProfile>> | undefined;

  async function nextMigrations(name: string, statements: string) {
    const folder = join(root, name);
    await cp(migrations, folder, { recursive: true });
    const journalFile = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalFile, "utf8")) as { entries: { idx: number; tag: string; when: number }[] };
    const last = journal.entries.at(-1)!;
    journal.entries.push({ ...last, idx: last.idx + 1, tag: "next_upgrade", when: last.when + 1 });
    await writeFile(journalFile, JSON.stringify(journal));
    await writeFile(join(folder, "next_upgrade.sql"), statements);
    return folder;
  }

  try {
    opened = await openLocalProfile(data, migrations, profile);
    const { db, storage, userId } = opened;
    const readRecords = (profile: NonNullable<typeof opened>) => profile.db.select().from(transactions).orderBy(asc(transactions.id));
    const before = await readRecords(opened);
    expect(before.length).toBeGreaterThan(0);
    const transaction = before.find(({ description }) => description === "Mercado da semana")!.id;
    const upload = await initUpload(db, userId, {
      filename: "synthetic.pdf", size: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex"),
    }, limits);
    if (!upload.ok) throw new Error("Missing synthetic upload");
    expect(await receiveUpload(db, storage, userId, upload.id, new Request("http://127.0.0.1/pending", {
      method: "PUT", headers: { "content-length": String(pdf.length) }, body: new Uint8Array(pdf),
    }), limits)).toBe("stored");
    expect(await completeUpload(db, storage, userId, upload.id, limits)).toEqual({ ok: true, state: "ready" });
    expect(await attachDocumentToTransaction(db, userId, transaction, upload.id)).toEqual({ ok: true });
    const [ready] = await storage.list("ready/");
    await opened.close();
    opened = undefined;
    expect(await readdir(profiles)).toEqual([profile.id]);

    // The SQL commits on the staged copy. Startup validation then fails because the owner is gone.
    const broken = await nextMigrations("broken-migrations", `
      UPDATE transactions SET description = 'Would overwrite the ledger';
      --> statement-breakpoint
      ALTER TABLE auth_users RENAME TO inaccessible_owner;
    `);
    await expect(openLocalProfile(data, broken, profile)).rejects.toBeInstanceOf(ProfileUpgradeError);
    expect((await readdir(profiles)).sort()).toEqual([`.${profile.id}.pre-upgrade`, profile.id]);
    expect(await readFile(join(checkpoint, "documents", ready.key))).toEqual(pdf);

    // Simulate interruption after the original directory was moved aside for publication.
    await rename(join(profiles, profile.id), join(profiles, `.${profile.id}.upgrade-original`));
    await mkdir(staged);
    await writeFile(join(staged, "incomplete"), "abandoned staging data");
    opened = await openLocalProfile(data, migrations, profile);
    expect((await readdir(profiles)).sort()).toEqual([`.${profile.id}.pre-upgrade`, profile.id]);
    expect(await readRecords(opened)).toEqual(before);
    expect(await readDocument(opened.db, opened.storage, opened.userId, upload.id, limits))
      .toEqual({ filename: "synthetic.pdf", bytes: pdf });
    expect((await getTransactionDocuments(opened.db, opened.userId, [transaction])).get(transaction)).toHaveLength(1);
    await opened.close();
    opened = undefined;

    const valid = await nextMigrations("valid-migrations", "ALTER TABLE transactions ADD COLUMN upgrade_probe text;");
    opened = await openLocalProfile(data, valid, profile);
    expect(await readRecords(opened)).toEqual(before);
    await opened.close();
    opened = undefined;
    await expect(openLocalProfile(data, migrations, profile)).rejects.toBeInstanceOf(ProfileSchemaError);

    // The retained physical checkpoint can still be opened by the old schema.
    opened = await openLocalProfile(join(checkpoint, "db"), migrations, profile);
    expect(await readRecords(opened)).toEqual(before);
    expect(await readDocument(opened.db, opened.storage, opened.userId, upload.id, limits))
      .toEqual({ filename: "synthetic.pdf", bytes: pdf });
  } finally {
    await opened?.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
