import { access, lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, count, eq, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import { syncBillItems } from "../domain/cards";
import { lockLedger, touchesClosedMonth } from "../domain/closed-months";
import { getAvailableMonths } from "../domain/data-dir";
import { readInvestimentosFile } from "../parsers/investimentos";
import { readMonthlyFile } from "../parsers/monthly";
import { readPlanoDeContasFile } from "../parsers/plano-de-contas";
import { parsePrevisto, readPrevistoFile } from "../parsers/previsto";
import { readRealFile } from "../parsers/real";
import type { AccountName, CategoryAmount } from "../types";
import type { Db } from "./client";
import {
  accounts,
  budgetEntries,
  cards,
  categories,
  categoryGroups,
  investmentValues,
  paymentMethods,
  transactions,
} from "./schema";

export interface ImportSummary {
  year: number;
  months: number;
  categories: number;
  transactions: number;
  budgetEntries: number;
  investmentAccounts: number;
}

// Category lookup key: Grupo + Subgrupo, as the sheets name them.
const key = (group: string, subgroup: string) => `${group}\u0000${subgroup}`;

/** Previsto subgroup cells → budget rows (group rows are their sum; an empty or zero cell = nothing planned). */
function budgetRows(previsto: CategoryAmount[], byName: Map<string, number>, year: number, userId: UserId) {
  return previsto.flatMap((r) => {
    if (!r.subgroup) return [];
    const categoryId = byName.get(key(r.group, r.subgroup));
    if (!categoryId) throw new Error(`Previsto: "${r.group} / ${r.subgroup}" is not in the plano de contas`);
    return r.monthlyCents.flatMap((amountCents, i) => (amountCents === 0 ? [] : [{ userId, categoryId, year, month: i + 1, amountCents }]));
  });
}

/**
 * The accounts, payment methods and card the sheets' codes refer to (what migrations 0001–0009 used to seed
 * for everyone, before each user had their own): made for `userId`, with the legs by account slug.
 */
async function seedReference(tx: Db, userId: UserId) {
  const ids = new Map<string, number>();
  const accountRows = [
    { slug: "contaCorrente", name: "Conta Corrente", type: "account" },
    { slug: "contaConjunta", name: "Conta Conjunta", type: "account" },
    { slug: "cartaoCredito", name: "Cartão de Crédito", type: "card" },
    { slug: "investimento", name: "Investimento", type: "investment" },
  ] as const;
  for (const [i, a] of accountRows.entries()) {
    const [row] = await tx.insert(accounts).values({ userId, ...a, sortOrder: i + 1, openingDate: "2026-01-01" }).returning({ id: accounts.id });
    ids.set(a.slug, row.id);
  }
  const method = (code: string, name: string, kind: "spend" | "income" | "transfer" | "card", from: string | null, to: string | null, archived = false) => ({
    userId, code, name, kind, fromAccountId: from ? ids.get(from)! : null, toAccountId: to ? ids.get(to)! : null, archivedAt: archived ? new Date() : null,
  });
  await tx.insert(paymentMethods).values([
    method("DP", "Depósito", "income", null, "contaCorrente"),
    method("DB", "Débito", "spend", "contaCorrente", null),
    method("CH", "Cheque", "spend", "contaCorrente", null),
    method("DI", "Dinheiro", "spend", "contaConjunta", null),
    method("RD", "Recibo em dinheiro", "income", null, "contaConjunta"),
    method("SQ", "Saque", "transfer", "contaCorrente", "contaConjunta"),
    method("IV", "Investimento", "transfer", "contaCorrente", "investimento"),
    method("CC", "Cartão de crédito", "card", null, "cartaoCredito"),
    method("PC", "Parcelamento no cartão de crédito", "card", null, "cartaoCredito", true),
    method("TR", "Transferência", "transfer", null, null),
  ]);
  await tx.insert(cards).values({ userId, name: "Cartão de Crédito", paymentMethodCode: "CC", startsOn: "2026-12-01", accountId: ids.get("cartaoCredito")!, paysWith: "DB" });
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

async function checkCsv(path: string) {
  const file = await lstat(path);
  if (!file.isFile() || file.size > 8 * 1024 * 1024) throw new Error("Unsupported CSV file");
}

/**
 * One-time import of the spreadsheet's CSV export into an empty database
 * (ADR-007). Every file is parsed before anything is written, and all writes
 * run in one transaction: a bad file or row leaves the database untouched.
 */
export async function importCsvs(db: Db, userId: UserId, dataDir: string): Promise<ImportSummary> {
  const [existing] = await db.select({ n: count() }).from(categories).where(eq(categories.userId, userId));
  if (existing.n > 0) {
    throw new Error("The database already has data: the CSV import only runs once, into an empty account.");
  }

  const months = await getAvailableMonths(dataDir);
  if (months.length === 0) throw new Error(`No monthly CSVs (jan.csv…dez.csv) in ${dataDir}`);
  const file = (name: string) => join(dataDir, name);
  const hasInvestments = await exists(file("investimentos.csv"));
  const names = ["plano-de-contas.csv", "real.csv", "previsto.csv", ...months.map((month) => `${month}.csv`)];
  if (hasInvestments) names.push("investimentos.csv");
  await Promise.all(names.map((name) => checkCsv(file(name))));
  const [plano, real, previsto, monthly, investments] = await Promise.all([
    readPlanoDeContasFile(file("plano-de-contas.csv")),
    readRealFile(file("real.csv")),
    readPrevistoFile(file("previsto.csv")),
    Promise.all(months.map((m) => readMonthlyFile(file(`${m}.csv`)))),
    hasInvestments ? readInvestimentosFile(file("investimentos.csv")) : [],
  ]);

  // F10 isn't in the sheet's plano de contas: the app pays card bills with it (ADR-018), next to F9.
  const f9 = plano.find((e) => e.code === "F9");
  if (f9 && !plano.some((e) => e.code === "F10")) plano.splice(plano.indexOf(f9) + 1, 0, { ...f9, code: "F10", subgroup: "Pagamento de fatura" });

  const firstDate = monthly.flatMap((m) => m.transactions)[0]?.date;
  if (!firstDate) throw new Error("The monthly CSVs have no transactions");
  const year = Number(firstDate.slice(0, 4));
  const firstMonth = monthly.findIndex((m) => m.transactions.length > 0);
  const firstMonthNumber = Number(monthly[firstMonth].transactions[0].date.slice(5, 7));

  // ADR-011: Receita = income; a subgroup the Real sheet lists = expense; else transfer (Saque).
  const inReal = new Set(real.filter((r) => r.subgroup).map((r) => key(r.group, r.subgroup!)));
  const kindOf = (group: string, subgroup: string) =>
    group === "Receita" ? "income" : inReal.has(key(group, subgroup)) ? "expense" : "transfer";

  return db.transaction(async (tx) => {
    await seedReference(tx as unknown as Db, userId);
    const groupIds = new Map<string, number>();
    for (const entry of plano) {
      if (groupIds.has(entry.group)) continue;
      const [row] = await tx
        .insert(categoryGroups)
        .values({ userId, name: entry.group, sortOrder: groupIds.size + 1 })
        .returning({ id: categoryGroups.id });
      groupIds.set(entry.group, row.id);
    }

    const byCode = new Map<string, { id: number; group: string; subgroup: string }>();
    const byName = new Map<string, number>();
    for (const [i, entry] of plano.entries()) {
      const [row] = await tx
        .insert(categories)
        .values({
          userId,
          groupId: groupIds.get(entry.group)!,
          code: entry.code,
          name: entry.subgroup,
          kind: kindOf(entry.group, entry.subgroup),
          role: entry.code === "F10" ? "card_bill_payment" : null,
          sortOrder: i + 1,
        })
        .returning({ id: categories.id });
      byCode.set(entry.code, { id: row.id, ...entry });
      byName.set(key(entry.group, entry.subgroup), row.id);
    }

    // Opening balances = the first imported month's "SALDO DO MÊS ANTERIOR".
    const openingDate = `${year}-${String(firstMonthNumber).padStart(2, "0")}-01`;
    for (const [slug, cents] of Object.entries(monthly[firstMonth].openingBalancesCents) as [AccountName, number][]) {
      await tx.update(accounts).set({ openingBalanceCents: cents, openingDate }).where(and(eq(accounts.slug, slug), eq(accounts.userId, userId)));
    }

    // Keep sheet order and a stable reference to the original row.
    const rows = monthly.flatMap((m, sheet) =>
      m.transactions.map((t, line) => {
        const category = byCode.get(t.code);
        if (!category) throw new Error(`${t.date} "${t.description}": category code ${t.code} is not in the plano de contas`);
        if (category.group !== t.group || category.subgroup !== t.subgroup) {
          throw new Error(
            `${t.date} "${t.description}": code ${t.code} is "${category.group} / ${category.subgroup}" in the plano de contas, not "${t.group} / ${t.subgroup}"`,
          );
        }
        return {
          userId,
          date: t.date,
          description: t.description,
          amountCents: t.amountCents,
          categoryId: category.id,
          paymentMethodCode: t.paymentMethod,
          sourceNamespace: "legacy-spreadsheet",
          sourceKey: `${months[sheet]}:${line + 1}`,
        };
      }),
    );
    for (let offset = 0; offset < rows.length; offset += 500) {
      const saved = await tx.insert(transactions).values(rows.slice(offset, offset + 500))
        .returning({ id: transactions.id, method: transactions.paymentMethodCode });
      for (const row of saved) if (row.method === "CC") await syncBillItems(tx, row.id);
    }

    const budget = budgetRows(previsto, byName, year, userId);
    if (budget.length > 0) await tx.insert(budgetEntries).values(budget);

    // The sheet's "Ativo N" blocks become investment accounts in EUR, each month's balance the account's value (T128).
    const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${accounts.sortOrder}), 0)`.mapWith(Number) }).from(accounts).where(eq(accounts.userId, userId));
    for (const [i, asset] of investments.entries()) {
      const [row] = await tx
        .insert(accounts)
        .values({ userId, name: asset.asset, type: "investment", sortOrder: top + 1 + i, openingBalanceCents: asset.initialCents, openingDate: `${year}-01-01` })
        .returning({ id: accounts.id });
      await tx.insert(investmentValues).values(asset.monthlyBalancesCents.map((balanceCents, m) => ({ accountId: row.id, year, month: m + 1, balanceCents })));
    }

    return {
      year,
      months: months.length,
      categories: plano.length,
      transactions: rows.length,
      budgetEntries: budget.length,
      investmentAccounts: investments.length,
    };
  });
}

/**
 * Loads one year's budget from a Previsto sheet export (a new year's
 * spreadsheet) into a database that has no budget for that year yet, instead
 * of copying the previous year's. The sheet must say the same year. One insert
 * statement: all rows or none.
 */
export async function importBudget(db: Db, userId: UserId, path: string, year: number): Promise<number> {
  await checkCsv(path);
  const csv = await readFile(path, "utf8");
  const sheetYear = Number(csv.split("\n")[1]?.split(";")[1]);
  if (sheetYear !== year) throw Object.assign(new Error("Budget year mismatch"), { code: "year" });
  const parsed = parsePrevisto(csv);
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    const [existing] = await tx.select({ n: count() }).from(budgetEntries)
      .where(and(eq(budgetEntries.year, year), eq(budgetEntries.userId, userId)));
    if (existing.n > 0) throw Object.assign(new Error("Budget already exists"), { code: "existing" });
    const names = await tx
      .select({ id: categories.id, group: categoryGroups.name, subgroup: categories.name })
      .from(categories)
      .innerJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
      .where(and(eq(categories.userId, userId), eq(categoryGroups.userId, userId)));
    const budget = budgetRows(parsed, new Map(names.map((c) => [key(c.group, c.subgroup), c.id])), year, userId);
    if (budget.length === 0) throw new Error("No budget values");
    const months = [...new Set(budget.map(({ month }) => month))].map((month) => ({ year, month }));
    if (await touchesClosedMonth(tx, userId, months)) throw Object.assign(new Error("Budget contains a closed month"), { code: "closed" });
    for (let offset = 0; offset < budget.length; offset += 1000) await tx.insert(budgetEntries).values(budget.slice(offset, offset + 1000));
    return budget.length;
  });
}
