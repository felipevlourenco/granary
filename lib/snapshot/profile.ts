import { createHash } from "node:crypto";
import { getTableColumns, getTableName, eq, and, asc, sql } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { UserId } from "../auth";
import * as schema from "../db/schema";
import { documentLimits } from "../domain/documents";
import { READY, type ObjectStorage } from "../storage/types";
import { backupFileSchema, InvalidBackup, readArchive, writeArchive } from "./archive";

type Database = PgliteDatabase<typeof schema>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Parents precede children. The owner is provisioned locally. Auth fields and unfinished uploads stay outside the archive.
const tables: PgTable[] = [
  schema.accounts, schema.paymentMethods, schema.categoryGroups, schema.categories, schema.transactions,
  schema.cards, schema.cardBills, schema.billItems, schema.budgetEntries, schema.savingsGoals, schema.investmentValues,
  schema.tourSeen, schema.exchangeRates, schema.closedMonths, schema.invoices, schema.invoiceTransactions,
  schema.invoiceReminderReads, schema.notificationReads, schema.documents,
];

const specs = tables.map((table) => {
  const name = getTableName(table);
  const fields = Object.values(getTableColumns(table));
  const ownerScoped = fields.some((column) => column.name === "user_id");
  const columns = fields.map((column) => column.name).filter((column) =>
    column !== "user_id" && (table !== schema.documents || column !== "client_ref"));
  const identities = fields.filter((column) => column.generatedIdentity).map((column) => column.name);
  return { name, ownerScoped, columns, identities };
});

const schemaHash = createHash("sha256").update(JSON.stringify(specs)).digest("hex");
const tableData = z.object({
  count: z.number().int().nonnegative(),
  rows: z.string(),
  identities: z.array(z.string().regex(/^[1-9]\d{0,18}$/).nullable()),
}).strict();

const manifestSchema = z.object({
  schema: z.literal(schemaHash),
  preferences: z.object({
    language: z.enum(["en", "pt-BR"]).nullable(),
    timeZone: z.string().max(100).nullable(),
    budgetFolded: z.array(z.string()),
  }).strict(),
  tables: z.array(tableData).length(specs.length),
  files: z.array(backupFileSchema),
}).strict();

type Manifest = z.infer<typeof manifestSchema>;
type Spec = (typeof specs)[number];

const id = sql.identifier;
const columnList = (names: string[]) => sql.join(names.map((name) => id(name)), sql`, `);

function restriction(spec: Spec, owner: UserId) {
  const scope = spec.ownerScoped ? sql`user_id = ${owner}` : sql`true`;
  return spec.name === "documents" ? sql`${scope} AND state = 'ready'` : scope;
}

async function dumpRows(tx: Transaction, spec: Spec, owner: UserId) {
  const { rows: [result] } = await tx.execute<{ count: number; rows: string }>(sql`
    SELECT count(*)::int AS count, coalesce(jsonb_agg(data ORDER BY data::text COLLATE "C"), '[]'::jsonb)::text AS rows
    FROM (
      SELECT to_jsonb(projected) AS data FROM (
        SELECT ${columnList(spec.columns)} FROM ${id(spec.name)} WHERE ${restriction(spec, owner)}
      ) AS projected
    ) AS records`);
  return result;
}

const sequence = (table: string, column: string) => sql`pg_get_serial_sequence(${`public.${table}`}, ${column})::regclass`;

async function identityValue(tx: Transaction, table: string, column: string) {
  const { rows: [row] } = await tx.execute<{ value: string | null }>(sql`
    SELECT last_value::text AS value FROM pg_sequences
    WHERE to_regclass(format('%I.%I', schemaname, sequencename)) = ${sequence(table, column)}`);
  if (!row) throw new InvalidBackup("Sequence is unavailable");
  return row.value;
}

async function filesFor(tx: Transaction, owner: UserId) {
  const { documents } = schema;
  return tx.select({ key: documents.storageKey, size: documents.byteSize, sha256: documents.sha256 })
    .from(documents).where(and(eq(documents.userId, owner), eq(documents.state, "ready"))).orderBy(asc(documents.storageKey));
}

export async function exportProfileBackup(db: Database, storage: ObjectStorage, owner: UserId, path: string) {
  return storage.exclusive(async () => {
    const manifest = await db.transaction(async (tx) => {
      const [preferences] = await tx.select({
        language: schema.authUsers.language, timeZone: schema.authUsers.timeZone, budgetFolded: schema.authUsers.budgetFolded,
      }).from(schema.authUsers).where(eq(schema.authUsers.id, owner));
      const data = [];
      for (const spec of specs) {
        const { count, rows } = await dumpRows(tx, spec, owner);
        const identities = [];
        for (const column of spec.identities) identities.push(await identityValue(tx, spec.name, column));
        data.push({ count, rows, identities });
      }
      return manifestSchema.parse({ schema: schemaHash, preferences, tables: data, files: await filesFor(tx, owner) });
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    await writeArchive(path, manifest, ({ key }) => storage.read(READY + key, documentLimits().maxFileBytes));
  });
}

async function ingestTable(tx: Transaction, spec: Spec, data: Manifest["tables"][number], owner: UserId) {
  if (data.identities.length !== spec.identities.length) throw new InvalidBackup("Invalid identity state");
  const names = [...spec.columns];
  const values = spec.columns.map((name) => sql`record.${id(name)}`);
  if (spec.ownerScoped) {
    names.push("user_id");
    values.push(sql`${owner}`);
  }
  await tx.execute(sql`
    INSERT INTO ${id(spec.name)} (${columnList(names)})
    SELECT ${sql.join(values, sql`, `)}
    FROM jsonb_populate_recordset(NULL::${id(spec.name)}, ${data.rows}::jsonb) AS record`);
  const actual = await dumpRows(tx, spec, owner);
  if (actual.count !== data.count || actual.rows !== data.rows) throw new InvalidBackup("Restored ledger rows differ");
  for (const [index, column] of spec.identities.entries()) {
    await tx.execute(sql`
      SELECT setval(${sequence(spec.name, column)},
        greatest(1, coalesce(${data.identities[index]}::bigint, 1), coalesce(max(${id(column)}), 1)),
        max(${id(column)}) IS NOT NULL OR ${data.identities[index] !== null})
      FROM ${id(spec.name)}`);
  }
}

/** Only a fresh, private staging database may receive the archive. Every archived owner reference is recreated locally. */
export async function ingestProfileBackup(db: Database, storage: ObjectStorage, owner: UserId, name: string, path: string) {
  await readArchive(path, (data) => manifestSchema.parse(data), async (manifest, readPdf) => {
    await db.transaction(async (tx) => {
      await tx.insert(schema.authUsers).values({
        id: owner, name, email: `${owner}@granary.invalid`, ...manifest.preferences,
      });
      for (const [index, spec] of specs.entries()) await ingestTable(tx, spec, manifest.tables[index], owner);
      const files = await filesFor(tx, owner);
      if (JSON.stringify(files) !== JSON.stringify(manifest.files)) throw new InvalidBackup("PDF inventory differs");
      for (const file of files) await storage.put(READY + file.key, await readPdf(file));
    });
  });
}
