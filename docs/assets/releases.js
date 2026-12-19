const repository = "felipevlourenco/granary";
const releases = `https://github.com/${repository}/releases`;

async function showLatestInstaller() {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;

  const release = await response.json();
  const version = release.tag_name;
  if (typeof version !== "string" || !/^v\d+\.\d+\.\d+$/.test(version) || !Array.isArray(release.assets)) return;

  const filename = `Granary-${version}-macOS-arm64.dmg`;
  const installerUrl = `${releases}/download/${version}/${filename}`;
  const installer = release.assets.find(asset =>
    asset?.name === filename && asset.state === "uploaded" && asset.browser_download_url === installerUrl
  );
  if (!installer) return;

  document.querySelector("#installer-link").href = installerUrl;
  document.querySelector("#installer-label").textContent = "Download DMG";
  document.querySelector("#release-info").textContent = `${version} · Apple Silicon · DMG`;
}

// The HTML links to the latest release if GitHub's API is unavailable.
showLatestInstaller().catch(() => {});
