import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { importBudget, openLocalProfile } from "../desktop/db-runtime";
import { undoSigningKey } from "../lib/auth";
import { authUsers, transactions } from "../lib/db/schema";
import { getMonthTransactions } from "../lib/domain/transactions";
import { transactionBillGraph, undoReferences } from "../lib/domain/deleted-transaction";
import { signUndo, verifyUndo } from "../lib/domain/transaction-undo-token";
import { countBudgetEntries } from "../lib/domain/budget";

test("colliding ledger IDs, preferences and undo offers stay in their own profile", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-isolation-"));
  const migrations = resolve("drizzle");
  const now = new Date(2030, 0, 21);
  const a = { id: "c59b2016-1a2e-4449-8c29-71cad4dc110e", name: "First demo", kind: "demo" } as const;
  const b = { id: "1162ef62-9739-470a-991c-b04d14fa4986", name: "Second demo", kind: "demo" } as const;
  const open = (profile: typeof a | typeof b) => openLocalProfile(join(root, profile.id, "db"), migrations, profile, undefined, now);
  let current: Awaited<ReturnType<typeof open>> | undefined;
  try {
    current = await open(a);
    await expect(open(b)).rejects.toThrow("already active");
    const [first] = await getMonthTransactions(current.db, current.userId, 2030, "jan");
    await current.db.update(transactions).set({ description: "First profile only" }).where(eq(transactions.id, first.id));
    await current.db.update(authUsers).set({ language: "pt-BR", budgetFolded: ["Moradia"] }).where(eq(authUsers.id, current.userId));
    const csv = join(root, "previsto.csv");
    const line = (name: string, value: string) => ["", name, value, ...Array<string>(11).fill("0,00"), value].join(";");
    await writeFile(csv, [
      ";Previsto", ";2031", ";Receita;Janeiro", line("Total da Receita Líquida", "0,00"),
      ";2 - Detalhamento de despesas", line("Alimentação", "111,20"), line("Supermercado", "111,20"),
      line("Total das despesas", "111,20"), ";Total de Despesas", ";Alimentação", ";Saldo Mensal",
    ].join("\n"));
    await expect(importBudget(current.db, current.userId, csv, 2031)).resolves.toBe(1);
    await expect(importBudget(current.db, current.userId, csv, 2031)).rejects.toMatchObject({ code: "existing" });
    const [row] = await current.db.select().from(transactions).where(eq(transactions.id, first.id));
    const references = (await undoReferences(current.db, current.userId, row))!;
    const graph = await transactionBillGraph(current.db, current.userId, row.id);
    const token = signUndo({ row, references, graph }, 90, undoSigningKey());
    await current.close();

    current = await open(b);
    const [second] = await getMonthTransactions(current.db, current.userId, 2030, "jan");
    expect(second.id).toBe(first.id);
    expect(second.description).toBe(first.description);
    const [preferences] = await current.db.select().from(authUsers);
    expect(preferences.language).toBeNull();
    expect(preferences.budgetFolded).toEqual([]);
    expect(await countBudgetEntries(current.db, current.userId, 2031)).toBe(0);
    expect(verifyUndo(token, current.userId, undoSigningKey())).toBeNull();
    await current.db.update(transactions).set({ description: "Second profile only" }).where(eq(transactions.id, second.id));
    await current.close();
    await expect(openLocalProfile(join(root, a.id, "db"), migrations, b, undefined, now)).rejects.toThrow("different owner");

    current = await open(a);
    const [reopened] = await getMonthTransactions(current.db, current.userId, 2030, "jan");
    expect(reopened).toMatchObject({ id: first.id, description: "First profile only" });
    const [saved] = await current.db.select().from(authUsers);
    expect(saved).toMatchObject({ language: "pt-BR", budgetFolded: ["Moradia"] });
    expect(await countBudgetEntries(current.db, current.userId, 2031)).toBe(1);
    expect(verifyUndo(token, current.userId, undoSigningKey())).toBeNull();
  } finally {
    await current?.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
