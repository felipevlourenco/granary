const { createHash, randomUUID } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const { mkdir, mkdtemp, rename, rm } = require("node:fs/promises");
const { dirname, join } = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { isProfileId, profileDirectory, saveRegistry } = require("./profile-registry.cjs");

const endpoint = "/api/granary-sync/v1/snapshot";
const mediaType = "application/vnd.granary.snapshot";
const maxBytes = 265 * 1024 * 1024;

function syncOrigin(input) {
  if (typeof input !== "string" || input.length > 512) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password && url.pathname === "/"
      && !url.search && !url.hash ? url.origin : null;
  } catch {
    return null;
  }
}

function validToken(token) {
  return typeof token === "string" && /^[A-Za-z0-9._~+\/=-]{1,2048}$/.test(token);
}

async function downloadSnapshot(origin, token, current, archive, fetchSnapshot) {
  const response = await fetchSnapshot(new URL(endpoint, origin), {
    method: "GET", redirect: "error", cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, Accept: mediaType, "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(120_000),
  });
  try {
    const length = response.headers.get("content-length");
    const revisionHeader = response.headers.get("granary-revision");
    const revision = Number(revisionHeader);
    const digest = response.headers.get("granary-sha256");
    const encoding = response.headers.get("content-encoding");
    if (response.status !== 200 || !response.body || response.headers.get("content-type") !== mediaType
      || (encoding && encoding !== "identity") || !/^[1-9]\d*$/.test(length ?? "") || Number(length) > maxBytes
      || !/^[1-9]\d*$/.test(revisionHeader ?? "") || !Number.isSafeInteger(revision)
      || !/^[a-f0-9]{64}$/.test(digest ?? "")) throw new Error("Invalid snapshot response");
    if (current && revision <= current.revision) {
      if (revision === current.revision && digest === current.digest) return null;
      throw new Error("Stale or rewritten snapshot");
    }
    const hash = createHash("sha256");
    let bytes = 0;
    const verify = new Transform({
      transform(chunk, _encoding, done) {
        bytes += chunk.length;
        if (bytes > Number(length)) return done(new Error("Snapshot exceeds declared length"));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(archive, { flags: "wx", mode: 0o600 }));
    if (bytes !== Number(length) || hash.digest("hex") !== digest) throw new Error("Damaged snapshot");
    return { revision, digest };
  } finally {
    if (response.body && !response.body.locked) await response.body.cancel().catch(() => {});
  }
}

async function syncMirror({ root, registry, profile, origin, token, restore, beforePublish, fetchSnapshot = fetch }) {
  const current = profile.sync;
  const existing = registry.profiles.find(({ id }) => id === profile.id);
  if (profile.kind !== "mirror" || !isProfileId(profile.id) || (current ? existing !== profile : existing)
    || syncOrigin(origin) !== origin || !origin || !validToken(token) || (current && current.origin !== origin)) {
    throw new Error("Invalid mirror configuration");
  }
  const generations = join(root, "profiles", profile.id, "generations");
  await mkdir(generations, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(generations, ".sync-"));
  const archive = join(staging, "snapshot.granarybackup");
  let unpublished;
  try {
    const snapshot = await downloadSnapshot(origin, token, current, archive, fetchSnapshot);
    if (!snapshot) return registry;
    const report = await restore(join(staging, "db"), profile, archive);
    if (!report || (current && (current.dataset !== report.dataset || current.ownerKey !== report.ownerKey
      || Date.parse(report.cutoff) < Date.parse(current.cutoff)))) throw new Error("Snapshot source changed");
    await rm(archive);
    const previous = current?.previous ?? (current && {
      generation: current.generation, revision: current.revision, digest: current.digest, cutoff: current.cutoff,
    });
    const sync = {
      ...snapshot, origin, generation: randomUUID(), dataset: report.dataset, ownerKey: report.ownerKey,
      cutoff: report.cutoff, ...(previous && { previous }),
    };
    const nextProfile = { ...profile, sync };
    const finalDirectory = dirname(profileDirectory(root, nextProfile));
    await beforePublish?.();
    await rename(staging, finalDirectory);
    unpublished = finalDirectory;
    const next = {
      ...registry,
      profiles: current ? registry.profiles.map((item) => item === profile ? nextProfile : item) : [...registry.profiles, nextProfile],
    };
    await saveRegistry(root, next);
    unpublished = undefined;
    if (current?.previous) await removeGeneration(root, profile, current.generation).catch(() => {});
    return next;
  } finally {
    await rm(unpublished ?? staging, { recursive: true, force: true }).catch(() => {});
  }
}

function removeGeneration(root, profile, generation) {
  const directory = dirname(profileDirectory(root, { ...profile, sync: { ...profile.sync, generation, previous: undefined } }));
  return rm(directory, { recursive: true, force: true });
}

module.exports = { endpoint, mediaType, syncMirror, syncOrigin, validToken, removeGeneration };
