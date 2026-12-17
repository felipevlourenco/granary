import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { asc } from "drizzle-orm";
import { expect, test } from "vitest";
import { openLocalProfile } from "../desktop/db-runtime";
import { loadRegistry, profileDirectory, saveRegistry } from "../desktop/profile-registry.cjs";
import { transactions } from "../lib/db/schema";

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
