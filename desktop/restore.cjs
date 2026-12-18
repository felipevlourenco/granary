const { join } = require("node:path");
const { restoreLocalProfile } = require("../.desktop/db-runtime.cjs");

const parent = process.parentPort;
parent.once("message", async ({ data }) => {
  try {
    const transfer = await restoreLocalProfile(data.dataDir, join(__dirname, "../drizzle"), data.profile, data.archive);
    parent.postMessage({ type: "restore-result", id: data.id, result: { ok: true, transfer: Boolean(transfer) } });
  } catch {
    // The archive can contain private text that appears in parse and database errors.
    parent.postMessage({ type: "restore-result", id: data.id, result: { error: "restore" } });
  }
});
