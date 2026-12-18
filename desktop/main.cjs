const { app, BrowserWindow, dialog, ipcMain, powerMonitor, protocol, safeStorage, session, utilityProcess } = require("electron");
const { randomBytes, randomUUID } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } = require("node:fs/promises");
const { basename, dirname, join, resolve, sep } = require("node:path");
const { capabilityHeader } = require("./request-guard.cjs");
const { loadRegistry, saveRegistry, profileName, profileDirectory } = require("./profile-registry.cjs");
const { syncMirror, syncOrigin, validToken, removeGeneration } = require("./mirror-sync.cjs");

const pickerURL = "granary-profile://picker/index.html";
const pickerFiles = new Map([
  ["/index.html", "text/html"], ["/picker.css", "text/css"], ["/picker.js", "text/javascript"],
]);
const screenRequests = new Set(["mainFrame", "worker", "stylesheet", "script", "image", "font", "xhr", "other"]);
const pdfExport = /^\/api\/documents\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/content$/i;
const csvExport = /^\/configuracoes\/export\/(entries|budget|investments|accounts|categories|methods)\.csv$/;

protocol.registerSchemesAsPrivileged([{ scheme: "granary-profile", privileges: { standard: true, secure: true } }]);
app.setName("Granary");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
const customUserData = app.commandLine.getSwitchValue("user-data-dir");
if (customUserData) {
  const directory = resolve(customUserData);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  app.setPath("userData", directory);
}
const root = join(app.getPath("userData"), "granary");

let registry;
let picker;
let pickerSession;
let active;
let owner;
let operation;
let quitting = false;
let quitReady = false;

function startUtility(profile, importDirectory) {
  const capability = randomBytes(32).toString("base64url");
  const child = utilityProcess.fork(join(__dirname, "server.cjs"), [], {
    serviceName: "Granary local server",
    env: { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let timeout;
  const ready = new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error("Local server startup timed out")), 45_000);
    child.once("spawn", () => child.postMessage({ type: "start", dataDir: profileDirectory(root, profile), profile, importDirectory, capability }));
    child.once("message", (message) => {
      if (message.type === "ready") resolve(message.origin);
      else reject(new Error("Local server startup failed"));
    });
    void exited.then(() => reject(new Error("Local server exited")));
  }).finally(() => clearTimeout(timeout));
  return { child, ready, exited, capability, profile, downloads: new Set() };
}

async function stopOwner() {
  const previous = owner;
  active = undefined;
  owner = undefined;
  if (!previous) return;
  for (const download of previous.downloads) download.cancel();
  if (previous.window && !previous.window.isDestroyed()) previous.window.destroy();
  const timeout = setTimeout(() => previous.child.kill(), 12_000);
  if (previous.child.pid) previous.child.postMessage({ type: "stop" });
  await previous.exited;
  clearTimeout(timeout);
  await previous.session?.closeAllConnections();
}

function secureSession(current) {
  current.setPermissionCheckHandler(() => false);
  current.setPermissionRequestHandler((_contents, _permission, finish) => finish(false));
}

function createWindow(current, preload, size) {
  const window = new BrowserWindow({ ...size, show: false, webPreferences: {
    session: current, preload: join(__dirname, preload), contextIsolation: true, sandbox: true,
    nodeIntegration: false, webSecurity: true, webviewTag: false, devTools: false,
  } });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return window;
}

async function openPicker() {
  if (quitting) return;
  if (picker && !picker.isDestroyed()) {
    if (picker.isMinimized()) picker.restore();
    picker.focus();
    return;
  }
  if (!pickerSession) {
    pickerSession = session.fromPartition("granary-profile-picker");
    secureSession(pickerSession);
    pickerSession.on("will-download", (event) => event.preventDefault());
    pickerSession.protocol.handle("granary-profile", async ({ url }) => {
      const target = new URL(url);
      const type = target.host === "picker" && !target.search && pickerFiles.get(target.pathname);
      if (!type) return new Response(null, { status: 404 });
      const bytes = await readFile(join(__dirname, "picker", target.pathname.slice(1)));
      return new Response(bytes, { headers: {
        "Content-Type": type,
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      } });
    });
    pickerSession.webRequest.onBeforeRequest((request, finish) => {
      const contentsId = picker && !picker.isDestroyed() ? picker.webContents.id : undefined;
      finish({ cancel: contentsId === undefined || request.webContentsId !== contentsId || !request.url.startsWith("granary-profile://picker/") });
    });
  }
  picker = createWindow(pickerSession, "picker-preload.cjs", { width: 580, height: 650, minWidth: 450, minHeight: 450, title: "Granary" });
  const current = picker;
  current.once("closed", () => { if (picker === current) picker = undefined; });
  current.webContents.on("will-navigate", (event) => event.preventDefault());
  current.webContents.on("will-redirect", (event) => event.preventDefault());
  current.once("ready-to-show", () => current.show());
  await current.loadURL(pickerURL);
}

async function activate(profile, nextRegistry, importDirectory) {
  await stopOwner();
  if (quitting) return;
  const next = owner = startUtility(profile, importDirectory);
  try {
    const origin = next.origin = await next.ready;
    if (quitting) return;
    const desktopSession = next.session = session.fromPartition(`granary-${randomUUID()}`);
    await desktopSession.setProxy({ mode: "direct" });
    secureSession(desktopSession);
    const window = next.window = createWindow(desktopSession, "app-preload.cjs", { width: 1380, height: 900, minWidth: 700, minHeight: 540 });
    const { webContents } = window;
    const sameOrigin = (url) => {
      const target = new URL(url);
      return target.protocol === "http:" && target.origin === origin;
    };
    const allowed = (request) => active === next && request.webContentsId === webContents.id
      && screenRequests.has(request.resourceType) && sameOrigin(request.url);
    desktopSession.webRequest.onBeforeRequest((request, finish) => finish({ cancel: !allowed(request) }));
    desktopSession.webRequest.onBeforeSendHeaders((request, finish) => {
      if (!allowed(request)) return finish({ cancel: true });
      const requestHeaders = request.requestHeaders;
      for (const name of Object.keys(requestHeaders)) {
        if (name.toLowerCase() === capabilityHeader) delete requestHeaders[name];
      }
      requestHeaders[capabilityHeader] = next.capability;
      finish({ requestHeaders });
    });
    desktopSession.on("will-download", (event, item, sender) => {
      const chain = item.getURLChain();
      const url = new URL(item.getURL());
      const pdf = pdfExport.test(url.pathname) && url.search === "?download=1";
      if (active !== next || sender !== webContents || chain.length !== 1 || !sameOrigin(url.href) || (!pdf && !csvExport.test(url.pathname))) {
        event.preventDefault();
        return;
      }
      item.setSaveDialogOptions({ filters: [pdf ? { name: "PDF", extensions: ["pdf"] } : { name: "CSV", extensions: ["csv"] }] });
      next.downloads.add(item);
      item.once("done", () => next.downloads.delete(item));
    });
    webContents.on("will-navigate", (event, url) => { if (!sameOrigin(url)) event.preventDefault(); });
    webContents.on("will-redirect", (event, url) => { if (!sameOrigin(url)) event.preventDefault(); });
    active = next;
    void next.exited.then(() => {
      if (owner !== next || quitting) return;
      void openPicker().then(stopOwner).then(() => {
        dialog.showErrorBox("Granary", "The local profile closed unexpectedly. Reopen it from the profile picker.");
      });
    });
    await window.loadURL(origin);
    if (quitting) return;
    const previous = profile.kind === "mirror" && profile.sync.previous;
    if (previous) {
      nextRegistry = {
        ...nextRegistry, profiles: nextRegistry.profiles.map((item) => item.id === profile.id
          ? { ...item, sync: { ...item.sync, previous: undefined } } : item),
      };
    }
    await saveRegistry(root, nextRegistry);
    registry = nextRegistry;
    if (previous) void removeGeneration(root, profile, previous.generation).catch(() => {});
    window.show();
    picker?.close();
  } catch (error) {
    await stopOwner();
    throw error;
  }
}

function runExclusive(task) {
  if (operation || quitting) return { error: "busy" };
  operation = Promise.resolve().then(task).finally(() => { operation = undefined; });
  return operation;
}

function fromWindow(event, window, urlIsTrusted) {
  return window && !window.isDestroyed() && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame && urlIsTrusted(event.senderFrame.url);
}

function pickerHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromWindow(event, picker, (url) => url === pickerURL) || quitting) return { error: "unavailable" };
    return handler(...args);
  });
}

function activeHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    const current = active;
    if (!current || quitting || !fromWindow(event, current.window, (url) => new URL(url).origin === current.origin)) {
      return { error: "unavailable" };
    }
    return handler(current, ...args);
  });
}

function utilityRequest(child, type, fields, timeoutMs, waitForSpawn = false) {
  const id = randomUUID();
  return new Promise((resolve) => {
    const finish = (result) => {
      clearTimeout(timeout);
      child.off("message", message);
      child.off("exit", exit);
      child.off("spawn", send);
      resolve(result);
    };
    const message = (reply) => { if (reply.type === `${type}-result` && reply.id === id) finish(reply.result); };
    const exit = () => finish({ error: "unavailable" });
    const timeout = setTimeout(() => finish({ error: "timeout" }), timeoutMs);
    child.on("message", message);
    child.once("exit", exit);
    const send = () => child.postMessage({ type, id, ...fields });
    if (waitForSpawn) child.once("spawn", send);
    else send();
  });
}

const backupType = { name: "Granary Backup", extensions: ["granarybackup"] };

async function restoreArchive(dataDir, profile, archive) {
  const child = utilityProcess.fork(join(__dirname, "restore.cjs"), [], {
    serviceName: "Granary profile restore",
    env: { NODE_ENV: "production" },
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    return await utilityRequest(child, "restore", { dataDir, profile, archive }, 180_000, true);
  } finally {
    if (child.pid) child.kill();
    await exited;
  }
}

async function restoreProfile(name) {
  const selected = await dialog.showOpenDialog(picker, { properties: ["openFile"], filters: [backupType] });
  if (selected.canceled || quitting) return { cancelled: true };

  const profile = { id: randomUUID(), name, kind: "local" };
  const finalDirectory = dirname(profileDirectory(root, profile));
  let staging;
  let moved = false;
  try {
    await mkdir(dirname(finalDirectory), { recursive: true, mode: 0o700 });
    staging = await mkdtemp(join(dirname(finalDirectory), ".restore-"));
    const response = await restoreArchive(join(staging, "db"), profile, selected.filePaths[0]);
    if (!response.ok || quitting) return { error: "restore" };

    await rename(staging, finalDirectory);
    moved = true;
    const next = { ...registry, profiles: [...registry.profiles, profile] };
    await saveRegistry(root, next);
    registry = next;
    return { ok: true, restored: true, transfer: Boolean(response.transfer) };
  } catch {
    return { error: "restore" };
  } finally {
    if (staging && !moved) await rm(staging, { recursive: true, force: true }).catch(() => {});
    if (moved && !registry.profiles.some(({ id }) => id === profile.id)) {
      await rm(finalDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const credentialPath = (profile) => join(root, "mirror-credentials", profile.id);

async function requireSecureStorage() {
  if (!(await safeStorage.isAsyncEncryptionAvailable())
    || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
    throw new Error("Secure storage unavailable");
  }
}

async function saveCredential(profile, token) {
  await requireSecureStorage();
  const path = credentialPath(profile);
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, await safeStorage.encryptStringAsync(token), { flag: "wx", mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function refreshMirror(profile, origin, token) {
  const previous = registry;
  registry = await syncMirror({
    root, registry, profile, origin, token,
    restore: async (dataDir, profile, archive) => {
      const result = await restoreArchive(dataDir, profile, archive);
      return result.transfer;
    },
    beforePublish: async () => {
      if (quitting) throw new Error("Granary is closing");
      if (owner?.profile.id === profile.id) await stopOwner();
      if (quitting) throw new Error("Granary is closing");
    },
  });
  return { ok: true, synced: registry !== previous, current: registry === previous };
}

function openProfile(profile, profiles, importDirectory) {
  return activate(profile, { ...registry, profiles, last: profile.id }, importDirectory)
    .then(() => ({ ok: true }), async () => {
      if (!picker && !quitting) await openPicker();
      return { error: importDirectory ? "import" : "open" };
    });
}

pickerHandler("picker:list", () => ({
  profiles: registry.profiles.map(({ id, name, kind, sync }) => ({ id, name, kind, cutoff: sync?.cutoff })),
  activeId: active?.profile.id ?? null,
}));
pickerHandler("picker:open", (id) => runExclusive(() => {
  const profile = registry.profiles.find((item) => item.id === id);
  return profile ? openProfile(profile, registry.profiles) : { error: "unavailable" };
}));
pickerHandler("picker:create", (input, mode, source) => runExclusive(async () => {
  const name = profileName(input);
  if (!name || !["local", "demo", "import", "backup", "mirror"].includes(mode)) return { error: "name" };
  if (registry.profiles.some((item) => item.name.toLowerCase() === name.toLowerCase())) return { error: "duplicate" };
  if (mode === "backup") return restoreProfile(name);
  if (mode === "mirror") {
    const origin = syncOrigin(source?.origin);
    const token = source?.token;
    if (!origin || !validToken(token)) return { error: "syncSetup" };
    const profile = { id: randomUUID(), name, kind: "mirror" };
    try {
      await saveCredential(profile, token);
      return await refreshMirror(profile, origin, token);
    } catch {
      await rm(credentialPath(profile), { force: true }).catch(() => {});
      return { error: "sync" };
    }
  }
  let importDirectory;
  if (mode === "import") {
    const selected = await dialog.showOpenDialog(picker, { properties: ["openDirectory"] });
    if (selected.canceled || quitting) return { cancelled: true };
    [importDirectory] = selected.filePaths;
  }
  const profile = { id: randomUUID(), name, kind: mode === "demo" ? "demo" : "local" };
  const directory = dirname(profileDirectory(root, profile));
  try {
    await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
    await mkdir(directory, { mode: 0o700 });
  } catch {
    return { error: "open" };
  }
  try {
    return await openProfile(profile, [...registry.profiles, profile], importDirectory);
  } finally {
    if (!registry.profiles.some(({ id }) => id === profile.id)) {
      if (owner?.profile.id === profile.id) await stopOwner();
      await rm(directory, { recursive: true, force: true });
    }
  }
}));
pickerHandler("picker:sync", (id) => runExclusive(async () => {
  const profile = registry.profiles.find((item) => item.id === id && item.kind === "mirror");
  if (!profile) return { error: "unavailable" };
  try {
    await requireSecureStorage();
    const { result: token, shouldReEncrypt } = await safeStorage.decryptStringAsync(await readFile(credentialPath(profile)));
    if (shouldReEncrypt) await saveCredential(profile, token);
    return await refreshMirror(profile, profile.sync.origin, token);
  } catch (error) {
    return { error: error.code === "ENOENT" ? "syncToken" : "sync" };
  }
}));
pickerHandler("picker:credential", (id, token) => runExclusive(async () => {
  const profile = registry.profiles.find((item) => item.id === id && item.kind === "mirror");
  if (!profile) return { error: "unavailable" };
  try {
    if (token === null) {
      await rm(credentialPath(profile), { force: true });
      return { ok: true, disconnected: true };
    }
    if (!validToken(token)) return { error: "syncSetup" };
    await saveCredential(profile, token);
    return { ok: true, credential: true };
  } catch {
    return { error: "sync" };
  }
}));
pickerHandler("picker:rename", (id, input) => runExclusive(async () => {
  const name = profileName(input);
  if (!name) return { error: "name" };
  if (!registry.profiles.some((item) => item.id === id)) return { error: "unavailable" };
  if (registry.profiles.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) return { error: "duplicate" };
  const profiles = registry.profiles.map((item) => item.id === id ? { ...item, name } : item);
  if (active?.profile.id === id) return openProfile(profiles.find((item) => item.id === id), profiles);
  try {
    const next = { ...registry, profiles };
    await saveRegistry(root, next);
    registry = next;
    return { ok: true };
  } catch {
    return { error: "open" };
  }
}));
activeHandler("profile:info", (current) => ({ name: current.profile.name, kind: current.profile.kind }));
activeHandler("profile:manage", () => openPicker().then(() => ({ ok: true }), () => ({ error: "open" })));
activeHandler("profile:budget", (current, year) => runExclusive(async () => {
  if (current.profile.kind === "mirror") return { error: "readOnly" };
  if (!Number.isInteger(year) || year < 1900 || year > 2100) return { error: "year" };
  const result = await dialog.showOpenDialog(current.window, {
    properties: ["openFile"], filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (result.canceled || quitting || active !== current) return { cancelled: true };
  return utilityRequest(current.child, "import-budget", { path: result.filePaths[0], year }, 30_000);
}));

activeHandler("profile:backup", (current) => runExclusive(async () => {
  try {
    const date = new Date().toISOString().slice(0, 10);
    const selected = await dialog.showSaveDialog(current.window, {
      defaultPath: join(app.getPath("documents"), `Granary-${date}.granarybackup`),
      filters: [backupType],
    });
    if (selected.canceled || quitting || active !== current || !selected.filePath) return { cancelled: true };
    const directory = await realpath(dirname(selected.filePath));
    const managed = await realpath(app.getPath("userData"));
    if (directory === managed || directory.startsWith(managed + sep)) return { error: "backup" };
    const filename = basename(selected.filePath);
    if (!filename.toLowerCase().endsWith(".granarybackup")) return { error: "backup" };
    return await utilityRequest(current.child, "backup", { path: join(directory, filename) }, 180_000);
  } catch {
    return { error: "backup" };
  }
}));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = picker ?? active?.window;
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.on("window-all-closed", () => { if (!operation && !quitting) app.quit(); });
  app.on("before-quit", (event) => {
    if (quitReady || (!owner && !operation)) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void Promise.resolve(operation).catch(() => {}).then(stopOwner).finally(() => {
      quitReady = true;
      app.quit();
    });
  });
  app.whenReady().then(async () => {
    const reconcile = () => active?.child.postMessage({ type: "reconcile-documents" });
    setInterval(reconcile, 24 * 60 * 60 * 1000).unref();
    powerMonitor.on("resume", () => {
      reconcile();
      if (active && !active.window.isDestroyed()) active.window.webContents.send("profile:resume");
    });
    registry = await loadRegistry(root);
    const profile = registry.profiles.find((item) => item.id === registry.last);
    if (profile) {
      const result = await runExclusive(() => openProfile(profile, registry.profiles));
      if (result.ok || quitting) return;
    }
    await openPicker();
  }).catch(() => {
    dialog.showErrorBox("Granary could not open", "Granary could not read the local profile registry.");
    app.quit();
  });
}
