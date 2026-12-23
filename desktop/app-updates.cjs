const feed = "https://github.com/felipevlourenco/granary/releases/latest/download/Granary-macOS-arm64-updates.json";

function startAppUpdates({
  updater, packaged, release, platform, arch,
  startupDelay = 15_000, interval = 6 * 60 * 60 * 1000,
}) {
  if (!packaged || !release || platform !== "darwin" || arch !== "arm64") return;

  let busy = false;
  let downloaded = false;
  const finish = () => { busy = false; };
  // An unavailable feed or a lost connection is normal for an offline app. Retry at the next check.
  updater.on("error", finish);
  updater.on("update-not-available", finish);
  updater.on("update-downloaded", () => {
    downloaded = true;
    finish();
  });
  try {
    updater.setFeedURL({ url: feed, serverType: "json" });
  } catch {
    return;
  }

  function check() {
    if (busy || downloaded) return;
    busy = true;
    try { updater.checkForUpdates(); } catch { finish(); }
  }

  const first = setTimeout(check, startupDelay);
  const timer = setInterval(check, interval);
  first.unref();
  timer.unref();
  // On macOS, Electron stages the signed update and applies it following a normal quit.
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

module.exports = { startAppUpdates };
