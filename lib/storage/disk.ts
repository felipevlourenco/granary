import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { ObjectStorage, StoredObject } from "./types";

const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const objectKey = new RegExp(`^(pending|ready)/(${uuid})$`);
const temporary = new RegExp(`^\\.(${uuid})\\.tmp$`);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function directory(path: string) {
  const entry = await lstat(path);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Unsafe document directory");
}

async function syncDirectory(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

export class DiskStorage implements ObjectStorage {
  private tail: Promise<unknown> = Promise.resolve();
  private constructor(private readonly root: string) {}

  static async open(root: string) {
    await mkdir(root, { mode: 0o700, recursive: true });
    const storage = new DiskStorage(root);
    await directory(root);
    for (const prefix of ["pending", "ready"] as const) {
      await mkdir(join(root, prefix), { mode: 0o700, recursive: true });
      await storage.directory(prefix);
    }
    return storage;
  }

  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async directory(prefix: "pending" | "ready") {
    await directory(this.root);
    const path = join(this.root, prefix);
    await directory(path);
    return path;
  }

  private async resolve(key: string) {
    const match = objectKey.exec(key);
    if (!match) throw new Error("Invalid document key");
    const folder = await this.directory(match[1] as "pending" | "ready");
    return { folder, file: join(folder, match[2]) };
  }

  async inspect(key: string) {
    const { file } = await this.resolve(key);
    const info = await lstat(file).catch((error) => { if (!missing(error)) throw error; return null; });
    return info?.isFile() ? { size: info.size } : null;
  }

  async read(key: string, maxBytes: number) {
    const { file } = await this.resolve(key);
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch((error) => { if (missing(error) || error.code === "ELOOP") return null; throw error; });
    if (!handle) return null;
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > maxBytes) throw new Error("Invalid stored document size");
      const bytes = Buffer.alloc(info.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== info.size) throw new Error("Stored document changed during read");
      return bytes.subarray(0, offset);
    } finally { await handle.close(); }
  }

  async put(key: string, bytes: Uint8Array) {
    const { folder, file } = await this.resolve(key);
    const staging = join(folder, `.${randomUUID()}.tmp`);
    const handle = await open(staging, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally { await handle.close(); }
      await rename(staging, file);
      await syncDirectory(folder);
    } finally {
      await unlink(staging).catch((error) => { if (!missing(error)) throw error; });
    }
  }

  async delete(key: string) {
    const { folder, file } = await this.resolve(key);
    try { await unlink(file); } catch (error) { if (missing(error)) return; throw error; }
    await syncDirectory(folder);
  }

  async list(prefix: "pending/" | "ready/"): Promise<StoredObject[]> {
    const folder = await this.directory(prefix === "pending/" ? "pending" : "ready");
    const objects: StoredObject[] = [];
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const key = prefix + item.name;
      if (!item.isFile() || !objectKey.test(key)) continue;
      const info = await lstat(join(folder, item.name));
      if (info.isFile()) objects.push({ key, lastModified: info.mtime });
    }
    return objects;
  }

  async removeStagingBefore(cutoff: number) {
    for (const prefix of ["pending", "ready"] as const) {
      const folder = await this.directory(prefix);
      for (const item of await readdir(folder, { withFileTypes: true })) {
        if (!item.isFile() || !temporary.test(item.name)) continue;
        const path = join(folder, item.name);
        const info = await lstat(path);
        if (info.isFile() && info.mtimeMs < cutoff) await unlink(path);
      }
    }
  }
}
