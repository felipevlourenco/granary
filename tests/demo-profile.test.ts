import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { openLocalProfile } from "../desktop/db-runtime";
import { getDb } from "../lib/db/client";
import { transactions } from "../lib/db/schema";
import { getMonthTransactions } from "../lib/domain/transactions";
import { requireUser, undoSigningKey } from "../lib/auth";

test("migrates a local profile and reopens it without reseeding deleted demo rows", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-demo-test-"));
  const migrations = resolve("drizzle");
  const now = new Date(2030, 0, 21);
  const demo = { id: "demo", kind: "demo", name: "Granary Demo" } as const;
  try {
    const opened = await openLocalProfile(join(root, "db"), migrations, demo, undefined, now);
    let firstKey: string;
    let updatedId: number;
    let deletedId: number;
    try {
      expect(getDb()).toBe(opened.db);
      const owner = await requireUser();
      firstKey = undoSigningKey();
      const rows = await getMonthTransactions(opened.db, owner, 2030, "jan");
      expect(rows).toHaveLength(8);
      expect(rows.some(({ description }) => description === "Salário demo")).toBe(true);
      [updatedId, deletedId] = rows.map(({ id }) => id);
      await opened.db.update(transactions).set({ description: "Persisted local edit" }).where(eq(transactions.id, updatedId));
      await opened.db.delete(transactions).where(eq(transactions.id, deletedId));
    } finally {
      await opened.close();
    }

    expect(getDb()).toBeNull();
    const reopened = await openLocalProfile(join(root, "db"), migrations, demo, undefined, now);
    try {
      const rows = await getMonthTransactions(reopened.db, await requireUser(), 2030, "jan");
      expect(rows).toHaveLength(7);
      expect(rows.find(({ id }) => id === updatedId)?.description).toBe("Persisted local edit");
      expect(rows.some(({ id }) => id === deletedId)).toBe(false);
      expect(undoSigningKey()).not.toBe(firstKey);
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);
