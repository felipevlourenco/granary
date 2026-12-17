const { app, BrowserWindow, dialog, session, utilityProcess } = require("electron");
const { randomBytes } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { capabilityHeader } = require("./request-guard.cjs");
const screenRequests = new Set(["mainFrame", "stylesheet", "script", "image", "font", "xhr", "other"]);

app.setName("Granary");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
const customUserData = app.commandLine.getSwitchValue("user-data-dir");
if (customUserData) {
  const directory = resolve(customUserData);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  app.setPath("userData", directory);
}

let server;
let window;
let quitting = false;

function startServer(capability) {
  const dataDir = join(app.getPath("userData"), "granary", "profiles", "demo", "db");
  const child = utilityProcess.fork(join(__dirname, "server.cjs"), [], {
    serviceName: "Granary local server",
    env: { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
  });
  server = child;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Local server startup timed out")), 45_000);
    child.once("spawn", () => child.postMessage({ type: "start", dataDir, capability }));
    child.once("message", (message) => {
      clearTimeout(timeout);
      if (message.type === "ready") resolve(message.origin);
      else reject(new Error("Local server startup failed"));
    });
    child.once("exit", () => {
      clearTimeout(timeout);
      server = undefined;
      if (quitting) app.quit();
      else if (window && !window.isDestroyed()) {
        dialog.showErrorBox("Granary closed", "The local server stopped. Open Granary again to reconnect to the demo profile.");
        app.quit();
      } else {
        reject(new Error("Local server exited"));
      }
    });
  });
}

async function launchWindow() {
  const capability = randomBytes(32).toString("base64url");
  const origin = await startServer(capability);
  if (quitting) return;
  const desktopSession = session.fromPartition("granary-demo");
  await desktopSession.setProxy({ mode: "direct" });
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.setPermissionRequestHandler((_contents, _permission, finish) => finish(false));
  desktopSession.on("will-download", (event) => event.preventDefault());

  window = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 700,
    minHeight: 540,
    show: false,
    webPreferences: {
      session: desktopSession, contextIsolation: true, sandbox: true,
      nodeIntegration: false, webSecurity: true, webviewTag: false, devTools: false,
    },
  });
  const { webContents } = window;
  const sameOrigin = (url) => {
    const target = new URL(url);
    return target.protocol === "http:" && target.origin === origin;
  };
  const allowed = (request) => request.webContentsId === webContents.id
    && screenRequests.has(request.resourceType) && sameOrigin(request.url);
  desktopSession.webRequest.onBeforeRequest((request, finish) => finish({ cancel: !allowed(request) }));
  desktopSession.webRequest.onBeforeSendHeaders((request, finish) => {
    if (!allowed(request)) {
      finish({ cancel: true });
      return;
    }
    const requestHeaders = request.requestHeaders;
    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === capabilityHeader) delete requestHeaders[name];
    }
    requestHeaders[capabilityHeader] = capability;
    finish({ requestHeaders });
  });
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event, url) => { if (!sameOrigin(url)) event.preventDefault(); });
  webContents.on("will-redirect", (event, url) => { if (!sameOrigin(url)) event.preventDefault(); });
  window.once("ready-to-show", () => window.show());
  await window.loadURL(origin);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (!server) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    const child = server;
    const timeout = setTimeout(() => child.kill(), 8_000);
    child.once("exit", () => clearTimeout(timeout));
    child.postMessage({ type: "stop" });
  });
  app.whenReady().then(launchWindow).catch(() => {
    if (!quitting) {
      dialog.showErrorBox("Granary could not open", "Close and reopen the built app to retry opening the local demo profile.");
      app.quit();
    }
  });
}
