const { createServer } = require("node:http");
const { join } = require("node:path");
const next = require("next");
const { config } = require("../.next/required-server-files.json");
const { openLocalProfile, importBudget, ProfileSchemaError, ProfileUpgradeError } = require("../.desktop/db-runtime.cjs");
const { prepareRequest, requestStatus } = require("./request-guard.cjs");

const parent = process.parentPort;
const hostname = "127.0.0.1";
const policy = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self'", "worker-src 'self'", "connect-src 'self'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

let profile;
let nextServer;
let handle;
let origin;
let capability;
let stopping = false;
let maintenance;
let reconciliation;
let rateWrite;
let activeUploads = 0;
const inFlight = new Set();

const listener = createServer({
  headersTimeout: 10_000,
  requestTimeout: 15_000,
  keepAliveTimeout: 5_000,
  maxHeaderSize: 64 * 1024,
}, (request, response) => {
  const status = requestStatus(request, capability, origin);
  if (status !== 200 || stopping || !handle) {
    response.writeHead(status === 200 ? 503 : status, { "Cache-Control": "no-store", Connection: "close" });
    response.end();
    return;
  }
  const upload = request.method === "PUT";
  if (upload && activeUploads >= 4) {
    response.writeHead(429, { "Cache-Control": "no-store", Connection: "close" }).end();
    return;
  }
  if (upload) activeUploads++;
  prepareRequest(request);
  response.setHeader("Content-Security-Policy", policy);
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "private, no-store");
  const work = Promise.resolve().then(() => handle(request, response)).catch(() => {
    if (response.headersSent) response.destroy();
    else response.writeHead(500).end();
  }).finally(() => {
    if (upload) activeUploads--;
    inFlight.delete(work);
  });
  inFlight.add(work);
});
listener.on("upgrade", (_request, socket) => socket.destroy());

async function start({ dataDir, profile: metadata, importDirectory, capability: key }) {
  capability = key;
  const root = join(__dirname, "..");
  profile = await openLocalProfile(dataDir, join(root, "drizzle"), metadata, importDirectory, undefined,
    () => parent.postMessage({ type: "upgrading" }));
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, hostname, () => {
      listener.off("error", reject);
      const { port } = listener.address();
      origin = `http://${hostname}:${port}`;
      resolve();
    });
  });
  nextServer = next({ dev: false, dir: root, conf: config, hostname, port: listener.address().port, httpServer: listener });
  await nextServer.prepare();
  handle = nextServer.getRequestHandler();
  parent.postMessage({ type: "ready", origin });
}

async function stop() {
  stopping = true;
  if (listener.listening) await new Promise((resolve) => listener.close(resolve));
  await Promise.all(inFlight);
  await maintenance;
  await reconciliation;
  await rateWrite;
  await nextServer?.close();
  await profile?.close();
}

let starting;
parent.on("message", ({ data }) => {
  if (data.type === "start" && !starting) {
    starting = start(data);
    starting.catch((error) => {
      // Log the runtime error class only. SQL and request failures may contain ledger data.
      console.error("Granary server could not start:", error.name);
      const reason = error instanceof ProfileUpgradeError ? "upgrade"
        : error instanceof ProfileSchemaError ? "schema" : "open";
      parent.postMessage({ type: "failed", reason });
    });
  }
  if (data.type === "stop") {
    stopping = true;
    Promise.resolve(starting).catch(() => {}).then(stop).then(
      () => process.exit(0), () => process.exit(1),
    );
  }
  if (data.type === "import-budget" && !stopping && profile) {
    if (maintenance) {
      parent.postMessage({ type: "import-budget-result", id: data.id, result: { error: "busy" } });
      return;
    }
    maintenance = importBudget(profile.db, profile.userId, data.path, data.year).then(
      (count) => parent.postMessage({ type: "import-budget-result", id: data.id, result: { count } }),
      (error) => parent.postMessage({ type: "import-budget-result", id: data.id, result: { error: error.code ?? "import" } }),
    ).finally(() => { maintenance = undefined; });
  }
  if (data.type === "backup" && !stopping && profile) {
    if (maintenance) {
      parent.postMessage({ type: "backup-result", id: data.id, result: { error: "busy" } });
      return;
    }
    maintenance = profile.backup(data.path).then(
      () => parent.postMessage({ type: "backup-result", id: data.id, result: { ok: true } }),
      () => parent.postMessage({ type: "backup-result", id: data.id, result: { error: "backup" } }),
    ).finally(() => { maintenance = undefined; });
  }
  if (data.type === "reconcile-documents" && !stopping && profile && !reconciliation) {
    reconciliation = profile.reconcileDocuments()
      .catch(() => console.error("Document reconciliation will retry later"))
      .finally(() => { reconciliation = undefined; });
  }
  if (data.type === "apply-rates" && !stopping && profile) {
    if (rateWrite || maintenance) {
      parent.postMessage({ type: "apply-rates-result", id: data.id, result: { error: "busy" } });
      return;
    }
    rateWrite = profile.applyRates(data.pair).then(
      (changed) => parent.postMessage({ type: "apply-rates-result", id: data.id, result: { changed } }),
      () => parent.postMessage({ type: "apply-rates-result", id: data.id, result: { error: "write" } }),
    ).finally(() => { rateWrite = undefined; });
  }
});
