import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { UserId } from "../auth";
import type * as schema from "./schema";
import type { ObjectStorage } from "../storage/types";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

interface LocalProfile {
  db: Db;
  userId: UserId;
  undoKey: string;
  name: string;
  storage: ObjectStorage;
}

declare global {
  var granaryLocalProfile: LocalProfile | undefined;
}

// The launcher and the bundled Next modules share the utility process global.
export function getDb(): Db | null {
  return globalThis.granaryLocalProfile?.db ?? null;
}

/** A foreign key violation (Postgres 23503), as thrown by Drizzle (it wraps the driver's error in `cause`). */
export const isForeignKeyError = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return (e?.cause?.code ?? e?.code) === "23503";
};

/** The check constraint a Postgres error (23514) broke, as thrown by Drizzle; null for any other error. */
export const brokenCheck = (error: unknown): string | null => {
  const e = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } } | null;
  const pg = e?.cause ?? e;
  return pg?.code === "23514" ? (pg.constraint ?? "") : null;
};
