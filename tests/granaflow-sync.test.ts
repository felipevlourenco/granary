import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, test, vi } from "vitest";
import { openLocalProfile, restoreLocalProfile } from "../desktop/db-runtime";
import type { UserId } from "../lib/auth";
import * as schema from "../lib/db/schema";
import { getAccountBalances } from "../lib/domain/balances";
import { documentLimits, readDocument } from "../lib/domain/documents";
import { exportGranaflowTransfer } from "../lib/snapshot/granaflow";

const require = createRequire(import.meta.url);
const { endpoint, mediaType, syncMirror, syncOrigin } = require("../desktop/mirror-sync.cjs");
const { loadRegistry, profileDirectory, saveRegistry } = require("../desktop/profile-registry.cjs");
const { requestStatus } = require("../desktop/request-guard.cjs");
const migrations = resolve("drizzle");
const origin = "https://granaflow.example.invalid";
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function fingerprint(path: string) {
  const entries = await readdir(path, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  return Promise.all(files.map(async (file) => [file, sha(await readFile(file))]));
}

test("a synthetic mirror publishes verified revisions and leaves the standalone profile byte-for-byte unchanged", async () => {
  const root = await mkdtemp(join(tmpdir(), "granary-mirror-"));
  const source = await PGlite.create();
  const db = drizzle(source, { schema });
  const owner = "synthetic-amber" as UserId;
  const standalone = { id: randomUUID(), name: "Separate standalone ledger", kind: "local" } as const;
  const mirror = { id: randomUUID(), name: "Synthetic Granaflow mirror", kind: "mirror" } as const;
  const pdfId = randomUUID();
  const newPdfId = randomUUID();
  const oldPdf = Buffer.from("%PDF-1.7\nSynthetic first revision\nstartxref\n9\n%%EOF\n");
  const newPdf = Buffer.from("%PDF-1.7\nSynthetic second revision\nstartxref\n9\n%%EOF\n");
  const files = new Map<string, Buffer>();
  const addPdf = async (id: string, pdf: Buffer) => {
    const key = randomUUID();
    files.set(key, pdf);
    await source.query("INSERT INTO documents (id, user_id, storage_key, filename, byte_size, sha256, state, invoice_id) VALUES ($1, $2, $3, 'fixture.pdf', $4, $5, 'ready', 51)",
      [id, owner, key, pdf.length, sha(pdf)]);
  };
  const path = join(root, "fixture.granarybackup");
  async function snapshot(id: UserId = owner) {
    await exportGranaflowTransfer(db, id, "synthetic-sync", path, async (key) => files.get(key) ?? null);
    return readFile(path);
  }
  let opened: Awaited<ReturnType<typeof openLocalProfile>> | undefined;

  try {
    const web = join(root, "web");
    await mkdir(join(web, "meta"), { recursive: true });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
    journal.entries = journal.entries.filter(({ idx }) => idx <= 31);
    await writeFile(join(web, "meta", "_journal.json"), JSON.stringify(journal));
    for (const { tag } of journal.entries) await copyFile(join(migrations, `${tag}.sql`), join(web, `${tag}.sql`));
    await migrate(db, { migrationsFolder: web });
    await source.exec(await readFile("tests/fixtures/granaflow-transfer.sql", "utf8"));
    await addPdf(pdfId, oldPdf);

    const standaloneDir = profileDirectory(root, standalone);
    opened = await openLocalProfile(standaloneDir, migrations, standalone);
    const [standaloneAccount] = await opened.db.select({ id: schema.accounts.id }).from(schema.accounts).limit(1);
    const standaloneAccountFilter = eq(schema.accounts.id, standaloneAccount.id);
    await opened.db.update(schema.accounts).set({ name: "Local edit stays here" }).where(standaloneAccountFilter);
    await opened.close();
    opened = undefined;
    const standaloneBefore = await fingerprint(join(standaloneDir, ".."));
    let registry = { version: 1, profiles: [standalone], last: standalone.id };
    await saveRegistry(root, registry);

    let revision = 1;
    let bytes = await snapshot();
    let digest = sha(bytes);
    const token = "synthetic-read-only-token";
    const fetchSnapshot = vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.href).toBe(origin + endpoint);
      expect(init).toMatchObject({ method: "GET", redirect: "error", headers: { Authorization: `Bearer ${token}` } });
      return new Response(new Uint8Array(bytes), { headers: {
        "Content-Type": mediaType, "Content-Length": String(bytes.length),
        "Granary-Revision": String(revision), "Granary-SHA256": digest,
      } });
    });
    const restore = vi.fn((dir: string, profile: typeof mirror, archive: string) => restoreLocalProfile(dir, migrations, profile, archive));
    const sync = (profile = registry.profiles[1] ?? mirror) =>
      syncMirror({ root, registry, profile, origin, token, restore, fetchSnapshot });

    registry = await sync();
    const first = registry.profiles[1];
    const firstDir = profileDirectory(root, first);
    expect(await sync()).toBe(registry);
    expect(restore).toHaveBeenCalledTimes(1);
    opened = await openLocalProfile(firstDir, migrations, first);
    expect((await opened.db.select().from(schema.transactions)).map(({ id }) => id).sort()).toEqual([11, 12, 13, 14]);
    expect(await readDocument(opened.db, opened.storage, opened.userId, pdfId, documentLimits()))
      .toEqual({ filename: "fixture.pdf", bytes: oldPdf });
    await expect(opened.db.update(schema.transactions).set({ description: "blocked" })).rejects.toMatchObject({ cause: { code: "25006" } });
    await opened.close();
    opened = undefined;

    await source.exec(`
      UPDATE transactions SET description = 'Updated invoice payment', amount_cents = 1700 WHERE id = 11;
      DELETE FROM transactions WHERE id = 14;
      INSERT INTO transactions (id, user_id, date, description, amount_cents, category_id, payment_method_code, installments)
        VALUES (15, 'synthetic-amber', '2026-03-05', 'New transaction', 700, 11, 'DB', 1);
    `);
    await source.query("DELETE FROM documents WHERE id = $1", [pdfId]);
    await addPdf(newPdfId, newPdf);
    revision = 2;
    bytes = await snapshot();
    digest = "0".repeat(64);
    await expect(sync()).rejects.toThrow("Damaged snapshot");
    expect(await loadRegistry(root)).toEqual(registry);

    digest = sha(bytes);
    registry = await sync();
    const second = registry.profiles[1];
    const secondDir = profileDirectory(root, second);
    expect(firstDir).not.toBe(secondDir);
    expect(await readdir(firstDir)).toContain("PG_VERSION");
    expect(registry.last).toBe(standalone.id);
    expect(registry.profiles[0]).toEqual(standalone);

    opened = await openLocalProfile(secondDir, migrations, second);
    const transactions = await opened.db.select().from(schema.transactions).orderBy(asc(schema.transactions.displayOrder));
    expect(transactions.map(({ id, description, sourceKey }) => [id, description, sourceKey])).toEqual([
      [11, "Updated invoice payment", "11"], [12, "Foreign exchange", "12"], [13, "Card instalments", "13"], [15, "New transaction", "15"],
    ]);
    const localBalance = await getAccountBalances(opened.db, opened.userId, new Date(2026, 2, 31));
    const sourceBalance = await getAccountBalances(db, owner, new Date(2026, 2, 31));
    expect(localBalance.map(({ id, cents }) => [id, cents])).toEqual(sourceBalance.map(({ id, cents }) => [id, cents]));
    expect(await readDocument(opened.db, opened.storage, opened.userId, newPdfId, documentLimits()))
      .toEqual({ filename: "fixture.pdf", bytes: newPdf });
    expect(await readDocument(opened.db, opened.storage, opened.userId, pdfId, documentLimits())).toBeNull();
    await opened.close();
    opened = undefined;

    revision = 1;
    await expect(sync()).rejects.toThrow("Stale or rewritten snapshot");
    revision = 2;
    digest = "a".repeat(64);
    await expect(sync()).rejects.toThrow("Stale or rewritten snapshot");
    revision = 3;
    bytes = await snapshot("synthetic-blue" as UserId);
    digest = sha(bytes);
    await expect(sync()).rejects.toThrow("Snapshot source changed");
    const finalRegistry = await readFile(join(root, "profiles.json"), "utf8");
    expect(finalRegistry).not.toContain(token);
    expect(JSON.parse(finalRegistry)).toEqual(registry);
    expect(await fingerprint(join(standaloneDir, ".."))).toEqual(standaloneBefore);
    opened = await openLocalProfile(standaloneDir, migrations, standalone);
    const [account] = await opened.db.select().from(schema.accounts).where(standaloneAccountFilter);
    expect(account.name).toBe("Local edit stays here");
    await opened.db.update(schema.accounts).set({ name: "Still editable" }).where(standaloneAccountFilter);
  } finally {
    await opened?.close();
    await source.close();
    await rm(root, { force: true, recursive: true });
  }
}, 60_000);

test("mirror routes accept authenticated reads and block mutation methods", () => {
  const local = "http://127.0.0.1:12345";
  const capability = "A".repeat(43);
  const headers = { host: "127.0.0.1:12345", origin: local, "x-granary-capability": capability, "content-length": "0" };
  expect(requestStatus({ headers, method: "GET", url: "/" }, capability, local, true)).toBe(200);
  expect(requestStatus({ headers, method: "HEAD", url: "/" }, capability, local, true)).toBe(200);
  for (const method of ["POST", "PUT", "DELETE"]) {
    expect(requestStatus({ headers, method, url: "/api/documents/00000000-0000-0000-0000-000000000000" }, capability, local, true)).toBe(405);
  }
  expect(requestStatus({ headers, method: "POST", url: "/" }, capability, local)).toBe(200);
  expect(syncOrigin("http://granaflow.example.invalid")).toBeNull();
  expect(syncOrigin("https://user@granaflow.example.invalid")).toBeNull();
  expect(syncOrigin("https://granaflow.example.invalid/api")).toBeNull();
  expect(syncOrigin(origin)).toBe(origin);
});
