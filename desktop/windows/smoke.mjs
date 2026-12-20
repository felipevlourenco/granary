import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { _electron } = require(process.env.GRANARY_SMOKE_PLAYWRIGHT);

const stage = process.env.GRANARY_SMOKE_STAGE;
const install = join(stage, "Installed app");
const userData = join(stage, "Disposable profiles");
const root = join(userData, "granary");
const bundle = join(install, "resources", "app");
const archive = join(stage, "Synthetic copy.granarybackup");
const original = "Synthetic Windows first profile";
const restored = "Restored Windows profile";
const marker = "Synthetic Windows receipt transaction";
const document = randomUUID();
const storageKey = randomUUID();
const pdf = Buffer.from("%PDF-1.7\nSynthetic Windows receipt\nstartxref\n9\n%%EOF\n");
const installers = process.argv[2];

let app;
const readRegistry = async () => JSON.parse(await readFile(join(root, "profiles.json"), "utf8"));

function installVersion(version) {
  execFileSync(join(installers, `Granary-Windows-x64-test-${version}.exe`), [
    "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-",
    `/DIR=${install}`, `/LOG=${join(stage, `install-${version}.log`)}`,
  ], { timeout: 240_000 });
}

async function start(version) {
  app = await _electron.launch({
    executablePath: join(install, "Granary.exe"),
    args: [`--user-data-dir=${userData}`],
    timeout: 90_000,
  });
  const actual = await app.evaluate(({ app: electron }) => ({
    data: electron.getPath("userData"), version: electron.getVersion(), arch: process.arch,
  }));
  assert.deepEqual(actual, { data: userData, version, arch: "x64" });
  await app.evaluate(({ utilityProcess }) => {
    const fork = utilityProcess.fork;
    utilityProcess.fork = (file, args, options) => {
      console.log("Starting Windows test utility.", file);
      const child = fork(file, args, { ...options, stdio: "pipe" });
      child.stdout?.on("data", (chunk) => console.log("Utility stdout:", chunk.toString()));
      child.stderr?.on("data", (chunk) => console.log("Utility stderr:", chunk.toString()));
      child.on("spawn", () => console.log("Utility spawned."));
      child.on("exit", (code) => console.log("Utility exit:", code));
      child.on("message", (message) => console.log("Utility message:", message.type, message.reason));
      return child;
    };
  });
  return app.firstWindow();
}

async function close() {
  const running = app;
  app = undefined;
  await running?.close();
}

async function dashboard(page, name) {
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/, { timeout: 45_000 });
  await page.locator(".dashboard-row").first().waitFor({ timeout: 45_000 });
  assert.equal((await page.evaluate(() => window.granary.profile())).name, name);
}

async function manage(page) {
  const [picker, result] = await Promise.all([
    app.waitForEvent("window"),
    page.evaluate(() => window.granary.manageProfiles()),
  ]);
  assert.equal(result.ok, true);
  await picker.waitForURL("granary-profile://picker/index.html");
  return picker;
}

async function openProfile(picker, name) {
  const open = picker.locator("li").filter({ hasText: name }).getByRole("button", { name: /^(Open|Abrir)$/ });
  const [page] = await Promise.all([app.waitForEvent("window"), picker.waitForEvent("close"), open.click()]);
  await dashboard(page, name);
  return page;
}

async function checkPdf(page, expected = pdf) {
  const result = await page.evaluate(async (id) => {
    const response = await fetch(`/api/documents/${id}/content`);
    return { status: response.status, bytes: Array.from(new Uint8Array(await response.arrayBuffer())) };
  }, document);
  assert.equal(result.status, 200);
  assert.deepEqual(Buffer.from(result.bytes), expected);
}

async function withProfile(profile, action) {
  const { openLocalProfile } = require(join(bundle, ".desktop", "db-runtime.cjs"));
  const runtime = await openLocalProfile(join(root, "profiles", profile.id, "db"), join(bundle, "drizzle"), profile);
  try { return await action(runtime); }
  finally { await runtime.close(); }
}

function ledger(profile) {
  return withProfile(profile, async ({ db, userId }) => (await db.$client.query(
    "SELECT id, date, description, amount_cents, category_id, payment_method_code FROM transactions WHERE user_id = $1 ORDER BY id",
    [userId],
  )).rows);
}

async function smoke() {
  assert.equal(process.platform, "win32");
  assert.equal(process.arch, "x64");
  installVersion("0.0.1");
  const serverFile = join(bundle, "desktop", "server.cjs");
  const server = await readFile(serverFile, "utf8");
  const log = 'console.error("Granary server could not start:", error.name);';
  assert.ok(server.includes(log));
  await writeFile(serverFile, server.replace(log, 'console.error("Synthetic startup diagnostic:", error);'));
  const fresh = await start("0.0.1");
  await fresh.waitForURL("granary-profile://picker/index.html");
  console.log("The installed x64 app opened a fresh profile picker.");
  assert.equal((await fresh.evaluate(() => window.profiles.list())).profiles.length, 0);
  await fresh.locator("#name").fill(original);
  await fresh.locator("#mode").selectOption("demo");
  const failureText = fresh.getByText("Granary could not open this profile. Try opening it again.", { exact: true });
  const firstProfileFailed = failureText.waitFor({ timeout: 90_000 }).then(() => { throw new Error("The fresh profile could not start"); });
  const [firstPage] = await Promise.race([firstProfileFailed, Promise.all([
    app.waitForEvent("window", { timeout: 90_000 }),
    fresh.waitForEvent("close", { timeout: 90_000 }),
    fresh.locator("#create button").click(),
  ])]).catch(async (error) => {
    if (!fresh.isClosed()) console.error("Profile picker status:", await fresh.locator("#status").textContent());
    console.error("Electron windows:", await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((window) => ({ visible: window.isVisible(), url: window.webContents.getURL() })),
    ));
    throw error;
  });
  await dashboard(firstPage, original);
  await close();
  const first = (await readRegistry()).profiles[0];
  console.log("The x64 installer opened a fresh picker and rendered a synthetic dashboard with non-loopback traffic blocked.");

  await withProfile(first, async ({ db, storage, userId }) => {
    await db.$client.query(
      "UPDATE transactions SET description = $1 WHERE id = (SELECT min(id) FROM transactions WHERE user_id = $2)",
      [marker, userId],
    );
    await storage.put("ready/" + storageKey, pdf);
    await db.$client.query(
      "INSERT INTO documents (id, user_id, storage_key, filename, byte_size, sha256, state) VALUES ($1, $2, $3, $4, $5, $6, 'ready')",
      [document, userId, storageKey, "synthetic.pdf", pdf.length, createHash("sha256").update(pdf).digest("hex")],
    );
  });
  const expectedLedger = await ledger(first);
  assert.ok(expectedLedger.some(({ description }) => description === marker));

  const reopened = await start("0.0.1");
  await dashboard(reopened, original);
  await checkPdf(reopened);
  // Supply only file selections. Backup/restore run through the app's normal IPC and utilities.
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, archive);
  const backup = await reopened.evaluate(() => window.granary.saveBackup());
  assert.equal(backup.ok, true);
  const picker = await manage(reopened);
  await picker.locator("#name").fill(restored);
  await picker.locator("#mode").selectOption("backup");
  await picker.locator("#create button").click();
  await picker.locator("li").filter({ hasText: restored }).waitFor({ timeout: 90_000 });
  const restoredPage = await openProfile(picker, restored);
  await checkPdf(restoredPage);
  await close();
  const before = await readRegistry();
  assert.equal(before.profiles.length, 2);
  const second = before.profiles.find(({ name }) => name === restored);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(await ledger(first), expectedLedger);
  assert.deepEqual(await ledger(second), expectedLedger);
  console.log("Offline backup restore created a distinct profile with identical synthetic ledger rows and PDF bytes.");

  installVersion("0.0.2");
  const afterUpgrade = await start("0.0.2");
  await dashboard(afterUpgrade, restored);
  assert.deepEqual(await readRegistry(), before);
  await checkPdf(afterUpgrade);
  const originalAfterUpgrade = await openProfile(await manage(afterUpgrade), original);
  await checkPdf(originalAfterUpgrade);
  await close();
  assert.deepEqual(await ledger(first), expectedLedger);
  assert.deepEqual(await ledger(second), expectedLedger);
  console.log("The second installer upgraded in place and preserved both profile IDs, all ledger rows, and both PDFs.");
}

smoke().catch((error) => { console.error(error); process.exitCode = 1; }).finally(close);
