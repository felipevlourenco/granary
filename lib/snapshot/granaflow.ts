import { createHash, randomUUID } from "node:crypto";
import { sql, eq, count, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import type { UserId } from "../auth";
import * as schema from "../db/schema";
import { backupFileSchema, InvalidBackup, writeArchive } from "./archive";
import { collectParity, transferSchema } from "./parity";
import { dumpRows, filesFor, manifestSchema, schemaHash, specs } from "./profile";

type Source = Pick<NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>, "transaction">;
type SourceTransaction = Parameters<Parameters<Source["transaction"]>[0]>[0];

export async function exportGranaflowTransfer(
  db: Source, owner: UserId, dataset: string, path: string,
  readPdf: (key: string, size: number) => Promise<Uint8Array | null>,
) {
  transferSchema.shape.dataset.parse(dataset);
  const ownerKey = createHash("sha256").update(dataset).update("\0").update(owner).digest("hex");
  const sourceNamespace = `${dataset}:${ownerKey}`;

  const snapshot = await db.transaction(async (tx: SourceTransaction) => {
    await tx.execute(sql`SET LOCAL TIME ZONE 'UTC'`);
    const { authUsers, documents } = schema;
    const [context] = await tx.select({
      language: authUsers.language,
      timeZone: authUsers.timeZone,
      cutoff: sql<string>`to_char(transaction_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      day: sql<string>`(transaction_timestamp() AT TIME ZONE coalesce(${authUsers.timeZone}, 'UTC'))::date::text`,
    }).from(authUsers).where(eq(authUsers.id, owner));
    if (!context) throw new InvalidBackup("The selected source owner does not exist");

    const { rows: [scope] } = await tx.execute<{ invalid: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM card_bills b JOIN cards c ON c.id = b.card_id JOIN transactions t ON t.id = b.paid_by
        WHERE c.user_id <> t.user_id AND (c.user_id = ${owner} OR t.user_id = ${owner})
        UNION ALL
        SELECT 1 FROM bill_items i JOIN card_bills b ON b.id = i.bill_id
        JOIN cards c ON c.id = b.card_id JOIN transactions t ON t.id = i.transaction_id
        WHERE c.user_id <> t.user_id AND (c.user_id = ${owner} OR t.user_id = ${owner})
      ) AS invalid`);
    if (scope.invalid) throw new InvalidBackup("The source has a cross-profile card reference");

    const sourceKeys = new Map<string, string>();
    const localKeys = Object.create(null) as Record<string, string>;
    const files = (await filesFor(tx, owner)).map((file) => {
      backupFileSchema.parse(file);
      const key = randomUUID();
      sourceKeys.set(key, file.key);
      localKeys[file.key] = key;
      return { ...file, key };
    }).sort((a, b) => a.key < b.key ? -1 : a.key === b.key ? 0 : 1);

    const data = [];
    for (const spec of specs) {
      const overrides: Record<string, SQL> | undefined = spec.name === "transactions" ? {
        display_order: sql`id::bigint`, source_namespace: sql`${sourceNamespace}::text`, source_key: sql`id::text`,
      } : spec.name === "documents" ? {
        storage_key: sql`${JSON.stringify(localKeys)}::jsonb ->> storage_key`,
      } : spec.name === "categories" ? {
        paid_once: sql`coalesce((to_jsonb(categories) ->> 'paid_once')::boolean, false)`,
      } : undefined;
      const records = await dumpRows(tx, spec, owner, overrides);
      // Source identities span all web owners. Fresh desktop sequences advance from this owner's restored rows.
      data.push({ ...records, identities: spec.identities.map(() => null) });
    }
    const states = await tx.select({ state: documents.state, count: count() })
      .from(documents).where(eq(documents.userId, owner)).groupBy(documents.state);
    const parity = await collectParity(tx, owner, context.day);
    const manifest = manifestSchema.parse({
      schema: schemaHash,
      preferences: { language: context.language, timeZone: context.timeZone, budgetFolded: [] },
      tables: data,
      files,
      transfer: { dataset, ownerKey, cutoff: context.cutoff, day: context.day, ...parity },
    });
    return { manifest, sourceKeys, states };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  // Ready object keys are immutable. If deletion or corruption races the database snapshot, no archive is published.
  await writeArchive(path, snapshot.manifest, async ({ key, size }) => {
    const sourceKey = snapshot.sourceKeys.get(key);
    if (!sourceKey) throw new InvalidBackup("A source PDF has no storage key");
    return readPdf(sourceKey, size);
  });
  return {
    cutoff: snapshot.manifest.transfer!.cutoff,
    records: Object.fromEntries(specs.map(({ name }, index) => [name, snapshot.manifest.tables[index].count])),
    months: snapshot.manifest.transfer!.months.length,
    pdfs: snapshot.manifest.files.length,
    excludedDocuments: Object.fromEntries(snapshot.states.filter(({ state }) => state !== "ready").map(({ state, count }) => [state, count])),
  };
}
