import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { resolve, join } from "node:path";
import { parseArgs } from "node:util";
import { AwsClient } from "aws4fetch";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { UserId } from "../lib/auth";
import * as schema from "../lib/db/schema";
import { InvalidBackup } from "../lib/snapshot/archive";
import { exportGranaflowTransfer } from "../lib/snapshot/granaflow";

function readablePdfDirectory(directory: string) {
  return async (key: string, size: number) => {
    const handle = await open(join(directory, "ready", key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== size) return null;
      const bytes = Buffer.alloc(size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return offset === size ? bytes.subarray(0, size) : null;
    } finally { await handle.close(); }
  };
}

function readableBucket() {
  const { GRANAFLOW_TRANSFER_S3_ENDPOINT: endpoint, GRANAFLOW_TRANSFER_S3_BUCKET: bucket,
    GRANAFLOW_TRANSFER_S3_ACCESS_KEY_ID: accessKeyId, GRANAFLOW_TRANSFER_S3_SECRET_ACCESS_KEY: secretAccessKey,
    GRANAFLOW_TRANSFER_S3_REGION: region = "auto" } = process.env;
  return async (key: string, size: number) => {
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new InvalidBackup("Set the source bucket variables when the profile has PDFs");
    }
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(bucket)) {
      throw new InvalidBackup("Use the HTTPS endpoint origin and a valid source bucket name");
    }
    url.pathname = `/${bucket}/ready/${key}`;
    const bucketClient = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region, retries: 0 });
    const response = await bucketClient.fetch(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if (response.status === 404) return null;
      throw new InvalidBackup(`Source PDF read failed (HTTP ${response.status})`);
    }
    const reader = response.body.getReader();
    const bytes = new Uint8Array(size);
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return offset === size ? bytes : null;
        if (offset + value.length > size) return null;
        bytes.set(value, offset);
        offset += value.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    owner: { type: "string" }, dataset: { type: "string" }, out: { type: "string" },
    "pdf-dir": { type: "string" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("Usage: pnpm transfer:export --owner OWNER --dataset DATASET --out FILE.granarybackup [--pdf-dir DIRECTORY]");
    return;
  }
  const database = process.env.GRANAFLOW_TRANSFER_DATABASE_URL;
  if (!database || !values.owner?.trim() || !values.dataset || !values.out?.endsWith(".granarybackup")) {
    throw new InvalidBackup("Set GRANAFLOW_TRANSFER_DATABASE_URL and pass --owner, --dataset and --out ending in .granarybackup");
  }
  const client = new Client({ connectionString: database, connectionTimeoutMillis: 15_000, statement_timeout: 120_000 });
  await client.connect();
  try {
    const report = await exportGranaflowTransfer(
      drizzle(client, { schema }), values.owner as UserId, values.dataset, resolve(values.out),
      values["pdf-dir"] ? readablePdfDirectory(resolve(values["pdf-dir"])) : readableBucket(),
    );
    console.log(JSON.stringify(report, null, 2));
  } finally { await client.end(); }
}

void main().catch((error: unknown) => {
  // Query or connection errors can embed SQL values and credentials.
  console.error(error instanceof InvalidBackup ? error.message : "Export failed. Check source access, schema compatibility and destination.");
  process.exitCode = 1;
});
