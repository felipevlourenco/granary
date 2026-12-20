import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

export async function openRegularFile(path: string, access: "r" | "r+" = "r") {
  if (process.platform !== "win32") {
    const mode = access === "r+" ? constants.O_RDWR : constants.O_RDONLY;
    return open(path, mode | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  }

  // Node does not expose O_NOFOLLOW on Windows. Reject links and verify the opened file's identity.
  const before = await lstat(path, { bigint: true });
  const unsafe = () => Object.assign(new Error("Unsafe local file"), { code: "ELOOP" });
  if (!before.isFile()) throw unsafe();
  const file = await open(path, access);
  try {
    const after = await file.stat({ bigint: true });
    if (!after.isFile() || before.ino !== after.ino || before.dev !== after.dev) throw unsafe();
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function flushDirectory(path: string) {
  // Node file handles cannot flush a directory on Windows. Flush file contents before renaming.
  if (process.platform === "win32") return;
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
