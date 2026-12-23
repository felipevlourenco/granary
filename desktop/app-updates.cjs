const feed = "https://github.com/felipevlourenco/granary/releases/latest/download/Granary-macOS-arm64-updates.json";

function startAppUpdates({
  updater, packaged, release, platform, arch,
  onStatus = /** @type {((status: string) => void) | null} */ (null),
  startupDelay = 15_000, interval = 6 * 60 * 60 * 1000,
}) {
  if (!packaged || !release || platform !== "darwin" || arch !== "arm64") return;

  let status = "idle";
  let stopped = false;
  const setStatus = (next) => {
    if (stopped || status === "ready" || next === status) return;
    status = next;
    onStatus?.(status);
  };
  // An unavailable feed or a lost connection is normal for an offline app. Retry at the next check.
  updater.on("error", () => setStatus("failed"));
  updater.on("update-available", () => setStatus("downloading"));
  updater.on("update-not-available", () => setStatus("current"));
  updater.on("update-downloaded", () => setStatus("ready"));
  try {
    updater.setFeedURL({ url: feed, serverType: "json" });
  } catch {
    return;
  }

  function check() {
    if (stopped || status === "checking" || status === "downloading" || status === "ready") return;
    clearTimeout(first);
    setStatus("checking");
    try { updater.checkForUpdates(); } catch { setStatus("failed"); }
  }

  const first = setTimeout(check, startupDelay);
  const timer = setInterval(check, interval);
  first.unref();
  timer.unref();
  // On macOS, Electron stages the signed update and applies it following a normal quit.
  return {
    check,
    status: () => status,
    stop() {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}

module.exports = { startAppUpdates };
