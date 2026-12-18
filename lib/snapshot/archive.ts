import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { type FileHandle, open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { documentLimits } from "../domain/documents";
import { pdfRefusal } from "../domain/pdf-check";

const magic = Buffer.from("GRANARY-BACKUP-1\n");
const headerBytes = magic.length + 4 + 32;
const maxManifest = 64 * 1024 * 1024;
const limits = documentLimits();

export const backupFileSchema = z.object({
  key: z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/),
  size: z.number().int().min(1).max(limits.maxFileBytes),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export type BackupFile = z.infer<typeof backupFileSchema>;

const envelope = z.object({
  files: z.array(backupFileSchema),
}).passthrough();

const digest = (data: Uint8Array) => createHash("sha256").update(data).digest();

export class InvalidBackup extends Error {}

function pdfSize(files: BackupFile[]) {
  if (new Set(files.map(({ key }) => key)).size !== files.length) throw new InvalidBackup("Duplicate PDF key");
  const size = files.reduce((total, file) => total + file.size, 0);
  if (size > limits.quotaBytes) throw new InvalidBackup("PDF quota exceeded");
  return size;
}

async function readExactly(handle: FileHandle, length: number, position: number) {
  const data = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(data, offset, length - offset, position + offset);
    if (!bytesRead) throw new InvalidBackup("Truncated backup");
    offset += bytesRead;
  }
  return data;
}

function checkPdf(data: Uint8Array | null, file: BackupFile): asserts data is Uint8Array {
  if (!data || pdfRefusal(data, file)) throw new InvalidBackup("PDF is missing or damaged");
}

/** The manifest is length-prefixed and hashed. The raw PDFs follow in manifest order. No entry stores a filesystem path. */
export async function writeArchive<T extends { files: BackupFile[] }>(
  path: string, manifest: T, readPdf: (file: BackupFile) => Promise<Uint8Array | null>,
) {
  pdfSize(manifest.files);
  const bytes = Buffer.from(JSON.stringify(manifest), "utf8");
  if (bytes.length > maxManifest) throw new InvalidBackup("Backup manifest is too large");
  const header = Buffer.alloc(headerBytes);
  magic.copy(header);
  header.writeUInt32BE(bytes.length, magic.length);
  digest(bytes).copy(header, magic.length + 4);

  const temporary = join(dirname(path), `.granary-backup-${randomUUID()}.tmp`);
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(header);
      await handle.writeFile(bytes);
      for (const file of manifest.files) {
        const data = await readPdf(file);
        checkPdf(data, file);
        await handle.writeFile(data);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readArchive<T, R>(
  path: string,
  decode: (manifest: unknown) => T,
  restore: (manifest: T, readPdf: (file: BackupFile) => Promise<Buffer>) => Promise<R>,
) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < headerBytes || info.size > headerBytes + maxManifest + limits.quotaBytes) {
      throw new InvalidBackup("Invalid backup size");
    }
    const header = await readExactly(handle, headerBytes, 0);
    if (!header.subarray(0, magic.length).equals(magic)) throw new InvalidBackup("Unsupported backup version");
    const length = header.readUInt32BE(magic.length);
    if (length === 0 || length > maxManifest) throw new InvalidBackup("Invalid manifest size");
    const bytes = await readExactly(handle, length, headerBytes);
    if (!timingSafeEqual(digest(bytes), header.subarray(magic.length + 4))) throw new InvalidBackup("Damaged backup manifest");
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    const { files } = envelope.parse(value);
    if (headerBytes + length + pdfSize(files) !== info.size) throw new InvalidBackup("Incorrect backup length");

    let offset = headerBytes + length;
    const offsets = new Map<string, number>();
    for (const file of files) {
      offsets.set(file.key, offset);
      offset += file.size;
    }
    return await restore(decode(value), async (file) => {
      const position = offsets.get(file.key);
      if (position === undefined) throw new InvalidBackup("Missing PDF");
      const data = await readExactly(handle, file.size, position);
      checkPdf(data, file);
      return data;
    });
  } finally {
    await handle.close();
  }
}
