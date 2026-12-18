const { randomUUID } = require("node:crypto");
const { lstat, mkdir, readFile, rename, rm, writeFile } = require("node:fs/promises");
const { join } = require("node:path");

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const legacyDemo = { id: "demo", name: "Granary Demo", kind: "demo" };
const hash = /^[a-f0-9]{64}$/;
const isProfileId = (id) => typeof id === "string" && uuid.test(id);

function validRevision(value) {
  return value && isProfileId(value.generation) && Number.isSafeInteger(value.revision) && value.revision > 0
    && hash.test(value.digest) && typeof value.cutoff === "string" && Number.isFinite(Date.parse(value.cutoff));
}

function profileName(input) {
  if (typeof input !== "string") return null;
  const name = input.trim();
  return name.length > 0 && name.length <= 60 && !/\p{Cc}/u.test(name) ? name : null;
}

function validProfile(profile) {
  return profile && (profile.id === "demo" ? profile.kind === "demo" : isProfileId(profile.id))
    && profileName(profile.name) === profile.name
    && (["local", "demo"].includes(profile.kind)
      || (profile.kind === "mirror" && validRevision(profile.sync) && typeof profile.sync.origin === "string"
        && /^[a-z0-9][a-z0-9-]{0,62}$/.test(profile.sync.dataset) && hash.test(profile.sync.ownerKey)
        && (profile.sync.previous === undefined || (validRevision(profile.sync.previous)
          && profile.sync.previous.generation !== profile.sync.generation))));
}

async function loadRegistry(root) {
  try {
    const registry = JSON.parse(await readFile(join(root, "profiles.json"), "utf8"));
    if (registry.version !== 1 || !Array.isArray(registry.profiles) || !registry.profiles.every(validProfile)
      || new Set(registry.profiles.map(({ id }) => id)).size !== registry.profiles.length
      || (registry.last !== null && !registry.profiles.some(({ id }) => id === registry.last))) {
      throw new Error("Invalid profile registry");
    }
    return registry;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    try {
      // Phase 1 used this directory directly. Keep the existing database and owner.
      if ((await lstat(join(root, "profiles", "demo", "db", "PG_VERSION"))).isFile()) {
        return { version: 1, profiles: [legacyDemo], last: legacyDemo.id };
      }
    } catch (legacyError) {
      if (legacyError.code !== "ENOENT") throw legacyError;
    }
    return { version: 1, profiles: [], last: null };
  }
}

async function saveRegistry(root, registry) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temporary = join(root, `profiles-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(registry) + "\n", { flag: "wx", mode: 0o600, flush: true });
    await rename(temporary, join(root, "profiles.json"));
  } finally {
    await rm(temporary, { force: true });
  }
}

function profileDirectory(root, profile) {
  if (!validProfile(profile)) throw new Error("Invalid local profile");
  return profile.kind === "mirror"
    ? join(root, "profiles", profile.id, "generations", profile.sync.generation, "db")
    : join(root, "profiles", profile.id, "db");
}

module.exports = { loadRegistry, saveRegistry, isProfileId, profileName, profileDirectory };
