import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { UserId } from "../lib/auth";
import type { Db } from "../lib/db/client";
import * as schema from "../lib/db/schema";
import { createCard, monthOf, syncBillItems } from "../lib/domain/cards";
import { ensureDefaults } from "../lib/domain/defaults";
import { ownedBy } from "../lib/domain/scope";

const demoOwner = "granary-demo" as UserId;

async function seedDemo(db: Db, now: Date) {
  const { accounts, authUsers, budgetEntries, categories, investmentValues, transactions } = schema;
  const months = Array.from({ length: 6 }, (_, index) =>
    new Date(now.getFullYear(), now.getMonth() - 5 + index, 1));

  await db.transaction(async (tx) => {
    // The owner is the seed marker. Create it and the entire demo in one
    // transaction, so relaunch never resurrects rows a user deleted.
    const [owner] = await tx.insert(authUsers).values({
      id: demoOwner, name: "Granary Demo", email: "demo@granary.invalid",
    }).onConflictDoNothing({ target: authUsers.id }).returning({ id: authUsers.id });
    if (!owner) return;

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
  });
}

export async function openDemoProfile(dataDir: string, migrationsFolder: string, now = new Date()) {
  if (globalThis.granaryLocalProfile) throw new Error("A local profile is already active");
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const engine = await PGlite.create({ dataDir, relaxedDurability: false });
  try {
    const db = drizzle(engine, { schema });
    await migrate(db, { migrationsFolder });
    await seedDemo(db, now);
    globalThis.granaryLocalProfile = { db, userId: demoOwner, undoKey: randomBytes(32).toString("base64url") };
    return {
      db,
      close: async () => {
        globalThis.granaryLocalProfile = undefined;
        await engine.close();
      },
    };
  } catch (error) {
    await engine.close();
    throw error;
  }
}
