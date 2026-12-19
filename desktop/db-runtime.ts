import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { UserId } from "../lib/auth";
import type { Db } from "../lib/db/client";
import { importBudget, importCsvs } from "../lib/db/import";
import * as schema from "../lib/db/schema";
import { createCard, monthOf, syncBillItems } from "../lib/domain/cards";
import { ensureDefaults } from "../lib/domain/defaults";
import { storeExchangeRates } from "../lib/domain/exchange-rates";
import type { Rates } from "../lib/exchange";
import { ownedBy } from "../lib/domain/scope";
import { DiskStorage } from "../lib/storage/disk";
import { sweepDocuments } from "../lib/domain/documents";
import { exportProfileBackup, ingestProfileBackup } from "../lib/snapshot/profile";
import { hasPendingProfileMigrations, recoverProfileUpgrade, upgradeProfile } from "./profile-upgrade";

export { ProfileSchemaError, ProfileUpgradeError } from "./profile-upgrade";

interface Profile {
  id: string;
  name: string;
  kind: "local" | "demo";
}

async function seedDemo(tx: Db, demoOwner: UserId, now: Date) {
  const { accounts, budgetEntries, categories, investmentValues, transactions } = schema;
  const months = Array.from({ length: 6 }, (_, index) =>
    new Date(now.getFullYear(), now.getMonth() - 5 + index, 1));

  await ensureDefaults(tx, demoOwner, months[0]);
  const card = await createCard(tx, demoOwner, {
    name: "Cartão Demo", code: "CC", firstMonth: monthOf(months[0]), paysWith: "DB",
  });
  if (!card.ok) throw new Error("Could not create the demo card");

  const ledger = await tx.select().from(accounts).where(ownedBy(accounts.userId, demoOwner));
  const investment = ledger.find((account) => account.type === "investment")!;
  const codes = await tx.select({ code: categories.code, id: categories.id })
    .from(categories).where(ownedBy(categories.userId, demoOwner));
  const category = Object.fromEntries(codes.map(({ code, id }) => [code, id]));
  const budget = [
    [category.M1, 96000], [category.A1, 32000], [category.A3, 11000],
    [category.T1, 9500], [category.P3, 4200], [category.L1, 12000],
  ];

  for (const [index, date] of months.entries()) {
    const month = monthOf(date);
    const period = { year: date.getFullYear(), month: date.getMonth() + 1 };
    const lastDay = index === months.length - 1 ? now.getDate() : 28;
    const entries = [
      [1, "Salário demo", 282000 + index * 1900, category.R1, "DP", 1],
      [1, "Aluguel do mês", 96000, category.M1, "DB", 1],
      [3, "Mercado da semana", 5200 + index * 460, category.A1, "DB", 1],
      [6, "Passe de transporte", 8700, category.T1, "DB", 1],
      [9, "Assinatura de música", 1199, category.P3, "DB", 1],
      [12, "Almoço na praça", 4200 + index * 300, category.A3, "DB", 1],
      [14, "Ingresso de cinema", 5900 + index * 420, category.L1, "CC", index === 5 ? 2 : 1],
      [16, "Aporte mensal", 21000, category.F9, "IV", 1],
    ] as const;
    const rows = await tx.insert(transactions).values(entries.map(
      ([day, description, amountCents, categoryId, paymentMethodCode, installments]) => ({
        userId: demoOwner, date: `${month}-${String(Math.min(day, lastDay)).padStart(2, "0")}`,
        description, amountCents, categoryId, paymentMethodCode, installments,
      }),
    )).returning({ id: transactions.id, method: transactions.paymentMethodCode });
    for (const row of rows.filter(({ method }) => method === "CC")) await syncBillItems(tx, row.id);
    await tx.insert(budgetEntries).values(budget.map(([categoryId, amountCents]) => ({
      ...period, userId: demoOwner, categoryId, amountCents,
    })));
    // These are illustrative month-end values. The open month carries the last one.
    if (index < months.length - 1) {
      await tx.insert(investmentValues).values({
        ...period, accountId: investment.id, balanceCents: 680000 + index * 25180,
      });
    }
  }
}

async function initializeProfile(db: Db, dataDir: string, profile: Profile, importDirectory: string | undefined, now: Date) {
  const userId = (profile.id === "demo" ? "granary-demo" : profile.id) as UserId;
  await db.transaction(async (tx) => {
    // The owner row is the seed marker. Initialize it atomically with the ledger.
    const currentOwners = await tx.select({ id: schema.authUsers.id, name: schema.authUsers.name }).from(schema.authUsers).limit(2);
    if (currentOwners.length) {
      const [current] = currentOwners;
      if (currentOwners.length !== 1 || current.id !== userId || importDirectory) {
        throw new Error("Profile database has a different owner or is already initialized");
      }
      if (current.name !== profile.name) {
        await tx.update(schema.authUsers).set({ name: profile.name }).where(eq(schema.authUsers.id, userId));
      }
      return;
    }
    await tx.insert(schema.authUsers).values({
      id: userId, name: profile.name, email: `${userId}@granary.invalid`,
    });
    if (importDirectory) await importCsvs(tx, userId, importDirectory);
    else if (profile.kind === "demo") await seedDemo(tx, userId, now);
    else await ensureDefaults(tx, userId, now);
  });
  const storage = await DiskStorage.open(join(dirname(dataDir), "documents"));
  await sweepDocuments(db, storage);
  return { userId, storage };
}

let opening = false;

export { importBudget };

export async function openLocalProfile(dataDir: string, migrationsFolder: string, profile: Profile, importDirectory?: string, now = new Date(), onUpgrade?: () => void) {
  if (opening || globalThis.granaryLocalProfile) throw new Error("A local profile is already active");
  opening = true;
  let engine: PGlite | undefined;
  try {
    const existing = await recoverProfileUpgrade(dataDir);
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    engine = await PGlite.create({ dataDir, relaxedDurability: false });
    if (existing && await hasPendingProfileMigrations(engine, migrationsFolder)) {
      onUpgrade?.();
      await engine.close();
      engine = undefined;
      await upgradeProfile(dataDir, async (stagedDataDir) => {
        const staged = await PGlite.create({ dataDir: stagedDataDir, relaxedDurability: false });
        try {
          const db = drizzle(staged, { schema });
          await migrate(db, { migrationsFolder });
          await initializeProfile(db, stagedDataDir, profile, importDirectory, now);
        } finally {
          await staged.close();
        }
      });
      engine = await PGlite.create({ dataDir, relaxedDurability: false });
    }
    const pg = engine;
    const db = drizzle(pg, { schema });
    if (!existing) await migrate(db, { migrationsFolder });
    const { userId, storage } = await initializeProfile(db, dataDir, profile, importDirectory, now);
    globalThis.granaryLocalProfile = { db, userId, name: profile.name, undoKey: randomBytes(32).toString("base64url"), storage };
    let closing: Promise<void> | undefined;
    return {
      db,
      userId,
      storage,
      applyRates: ({ rates, fetchedAt }: { rates: Required<Rates>; fetchedAt: number }) =>
        storeExchangeRates(db, userId, rates, new Date(fetchedAt)),
      backup: (path: string) => exportProfileBackup(db, storage, userId, path),
      reconcileDocuments: () => sweepDocuments(db, storage),
      close: () => closing ??= pg.close().finally(() => { globalThis.granaryLocalProfile = undefined; }),
    };
  } catch (error) {
    await engine?.close();
    throw error;
  } finally {
    opening = false;
  }
}

// Runs in a separate utility process against a never-published directory.
export async function restoreLocalProfile(dataDir: string, migrationsFolder: string, profile: Profile, archive: string) {
  await mkdir(dataDir, { mode: 0o700 });
  const pg = await PGlite.create({ dataDir, relaxedDurability: false });
  try {
    const db = drizzle(pg, { schema });
    await migrate(db, { migrationsFolder });
    const storage = await DiskStorage.open(join(dirname(dataDir), "documents"));
    const transfer = await ingestProfileBackup(db, storage, profile.id as UserId, profile.name, archive);
    if (transfer) {
      await writeFile(join(dirname(dataDir), "transfer.json"), JSON.stringify(transfer) + "\n", {
        flag: "wx", mode: 0o600, flush: true,
      });
    }
    return transfer;
  } finally {
    await pg.close();
  }
}
