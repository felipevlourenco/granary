import { constants } from "node:fs";
import { cp, lstat, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { flushDirectory, openRegularFile } from "../lib/storage/local-files";

function upgradePaths(dataDir: string) {
  const profile = dirname(dataDir);
  const parent = dirname(profile);
  const name = basename(profile);
  return {
    profile, parent, staged: join(parent, `.${name}.upgrade`),
    checkpoint: join(parent, `.${name}.pre-upgrade`), original: join(parent, `.${name}.upgrade-original`),
  };
}

async function entryAt(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function flushFile(path: string) {
  // Windows FlushFileBuffers requires write access even if the handle only flushes the file.
  const handle = await openRegularFile(path, process.platform === "win32" ? "r+" : "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function flushProfile(path: string) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) await flushProfile(child);
    else if (entry.isFile()) await flushFile(child);
    else throw new Error("Unsafe entry in a staged profile");
  }
  await flushDirectory(path);
}

export class ProfileUpgradeError extends Error {
  override name = "ProfileUpgradeError";
}

export class ProfileSchemaError extends Error {
  override name = "ProfileSchemaError";
}

/** Recover a publication interrupted between the two renames before opening PGlite. */
export async function recoverProfileUpgrade(dataDir: string) {
  const { profile, parent, staged, original } = upgradePaths(dataDir);
  if (!(await entryAt(profile)) && (await entryAt(original))?.isDirectory()) {
    await rename(original, profile);
    await flushDirectory(parent);
  }
  await rm(staged, { recursive: true, force: true });
  if (await entryAt(profile)) await rm(original, { recursive: true, force: true });
  return (await entryAt(join(dataDir, "PG_VERSION")))?.isFile() ?? false;
}

export async function hasPendingProfileMigrations(pg: PGlite, migrationsFolder: string) {
  const expected = readMigrationFiles({ migrationsFolder });
  const { rows: [journal] } = await pg.query<{ present: boolean }>(
    "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present",
  );
  if (!journal.present) return true;
  const { rows: applied } = await pg.query<{ hash: string; created_at: string }>(
    "SELECT hash, created_at::text FROM drizzle.__drizzle_migrations ORDER BY id",
  );
  if (applied.some((entry, index) => entry.hash !== expected[index]?.hash || entry.created_at !== String(expected[index]?.folderMillis))) {
    throw new ProfileSchemaError("Profile migration history does not match this build");
  }
  return applied.length < expected.length;
}

async function copyProfile(source: string, destination: string) {
  await cp(source, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
    mode: constants.COPYFILE_FICLONE,
  });
}

/** Checkpoint the closed database and its PDFs before any migration can change either. */
export async function upgradeProfile(dataDir: string, prepare: (stagedDataDir: string) => Promise<void>) {
  const { profile, parent, staged, checkpoint, original } = upgradePaths(dataDir);
  try {
    await copyProfile(profile, staged);
    await flushProfile(staged);
    await rm(checkpoint, { recursive: true, force: true });
    await rename(staged, checkpoint);
    await flushDirectory(parent);

    await copyProfile(checkpoint, staged);
    await prepare(join(staged, basename(dataDir)));
    await flushProfile(staged);

    await rename(profile, original);
    try {
      await flushDirectory(parent);
      await rename(staged, profile);
    } catch (error) {
      await rename(original, profile);
      await flushDirectory(parent);
      throw error;
    }
  } catch (cause) {
    if (!(await entryAt(profile))) throw cause;
    throw new ProfileUpgradeError("Profile upgrade failed before publication", { cause });
  } finally {
    await rm(staged, { recursive: true, force: true }).catch(() => {});
  }
  await flushDirectory(parent);
  await rm(original, { recursive: true, force: true }).catch(() => {});
}
