const { join } = require("node:path");

const { GRANARY_SIGNING_IDENTITY: identity, GRANARY_SIGNING_KEYCHAIN: keychain } = process.env;

if (Boolean(identity) !== Boolean(keychain)) {
  throw new Error("Developer ID signing requires both a signing identity and its keychain.");
}

module.exports = {
  // Next-intl uses this optional watcher only for development tooling.
  rebuildConfig: { ignoreModules: ["@parcel/watcher"] },
  packagerConfig: {
    ...(identity && {
      osxSign: {
        identity,
        keychain,
        continueOnError: false,
        optionsForFile: () => ({ hardenedRuntime: true }),
      },
    }),
    icon: process.platform === "win32"
      ? join(__dirname, "desktop", "windows", "Granary.ico")
      : join(__dirname, "app", "Granary.icns"),
    appBundleId: "com.felipevlourenco.granary",
    // Keep Next's runtime and PGlite's WASM/data on the real filesystem.
    asar: false,
    extraResource: ["app/fonts/OFL-Plus-Jakarta-Sans.txt"],
    ignore: [
      /^\/(?:\.git|\.github|app|components|docs|i18n|lib|messages|scripts|styles|tests)(?:\/|$)/,
      /\.granarybackup$/i,
      /^\/\.desktop\/export-granaflow\.cjs$/,
      /^\/\.next\/(?:cache|dev|diagnostics|types)(?:\/|$)/,
      /^\/drizzle\/meta\/(?!_journal\.json$)/,
      /^\/desktop\/(?:(?:db-runtime|profile-upgrade)\.ts|build-next\.cjs|make-dmg\.sh)$/,
    /^\/desktop\/windows(?:\/|$)/,
      /^\/(?:\.env[^/]*|forge\.config\.cjs|next\.config\.ts|eslint\.config\.mjs|vitest\.config\.mts|pnpm-(?:lock|workspace)\.yaml|tsconfig\.[^/]+|next-env\.d\.ts)$/,
    ],
  },
};
