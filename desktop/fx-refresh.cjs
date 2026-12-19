const { randomUUID } = require("node:crypto");
const { mkdir, readFile, rename, rm, writeFile } = require("node:fs/promises");
const { join } = require("node:path");

const day = 86_400_000;
const dueHour = 6 * 3_600_000;
const retryDelays = [5 * 60_000, 30 * 60_000];
const validKey = (key) => typeof key === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(key);
const windowStart = (time) => Math.floor((time - dueHour) / day) * day + dueHour;

function ratePair(value) {
  const { BRL, USD } = value ?? {};
  if (![BRL, USD].every((rate) => Number.isFinite(rate) && rate >= 0.00005 && rate < 99_999_999.99995)) return null;
  return { BRL: Number(BRL.toFixed(4)), USD: Number(USD.toFixed(4)) };
}

async function optionalRead(path) {
  try { return await readFile(path); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function replaceFile(directory, path, bytes) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, randomUUID());
  try {
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o600, flush: true });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function fetchRates(key, signal, request) {
  const response = await request(`https://v6.exchangerate-api.com/v6/${key}/latest/EUR`, {
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { error: [401, 403].includes(response.status) ? "providerRejected" : "refreshFailed", retry: response.status >= 500 || response.status === 429 };
  }
  // The documented EUR response is a few KB. Bound the body before parsing it.
  const reader = response.body?.getReader();
  if (!reader) return { error: "refreshFailed" };
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 64 * 1024) {
        await reader.cancel();
        return { error: "refreshFailed" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { return { error: "refreshFailed" }; }
  if (body?.result === "error") {
    const rejected = ["invalid-key", "inactive-account"].includes(body["error-type"]);
    return { error: rejected ? "providerRejected" : "refreshFailed" };
  }
  const rates = body?.result === "success" && body.base_code === "EUR" && ratePair(body.conversion_rates);
  return rates ? { rates } : { error: "refreshFailed" };
}

async function openFxRefresh({ directory, safeStorage, request = fetch, now = Date.now }) {
  const keyPath = join(directory, "key");
  const cachePath = join(directory, "rates.json");
  let encrypted = await optionalRead(keyPath);
  let cache;
  try {
    const bytes = await optionalRead(cachePath);
    const saved = bytes && JSON.parse(bytes.toString("utf8"));
    const rates = ratePair(saved?.rates);
    if (rates && Number.isSafeInteger(saved.fetchedAt) && saved.fetchedAt > 0 && saved.fetchedAt <= now()) {
      cache = { rates, fetchedAt: saved.fetchedAt };
    }
  } catch { /* An unreadable cache does not affect the rates already inside profiles. */ }

  let failure;
  let attempts = 0;
  let retryAt = 0;
  let attemptWindow;
  let changing = false;
  let flight;
  let controller;
  const status = () => ({ configured: Boolean(encrypted), failure });
  const resetAttempts = () => { failure = undefined; attempts = 0; retryAt = 0; };

  async function refresh() {
    if (flight) return flight;
    const started = now();
    const window = windowStart(started);
    if (changing || !encrypted || cache?.fetchedAt >= window) return;
    if (window !== attemptWindow) {
      attemptWindow = window;
      resetAttempts();
    }
    if (started < retryAt) return;
    const { signal } = controller = new AbortController();
    flight = (async () => {
      let key;
      try {
        if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error();
        const decrypted = await safeStorage.decryptStringAsync(encrypted);
        key = decrypted.result;
        if (!validKey(key)) throw new Error();
        if (decrypted.shouldReEncrypt && !signal.aborted) {
          const rotated = await safeStorage.encryptStringAsync(key);
          await replaceFile(directory, keyPath, rotated);
          encrypted = rotated;
        }
      } catch {
        if (!signal.aborted) {
          failure = "secureStorage";
          retryAt = now() + retryDelays[0];
        }
        return;
      }
      if (signal.aborted) return;
      let result;
      try { result = await fetchRates(key, signal, request); }
      catch { result = { error: "refreshFailed", retry: true }; }
      if (signal.aborted) return;
      if (result.rates) {
        try {
          const next = { rates: result.rates, fetchedAt: now() };
          await replaceFile(directory, cachePath, JSON.stringify(next));
          cache = next;
          resetAttempts();
          return;
        } catch { result = { error: "refreshFailed" }; }
      }
      failure = result.error;
      const delay = result.retry && retryDelays[attempts++];
      retryAt = delay ? now() + delay : window + day;
    })().finally(() => { flight = undefined; controller = undefined; });
    return flight;
  }

  async function setKey(key) {
    if (key !== null && !validKey(key)) return { error: "invalidKey" };
    if (changing) return { error: "busy" };
    changing = true;
    controller?.abort();
    try {
      await flight;
      if (key === null) {
        await rm(keyPath, { force: true });
        encrypted = undefined;
      } else {
        if (!await safeStorage.isAsyncEncryptionAvailable()) return { error: "secureStorage" };
        const replacement = await safeStorage.encryptStringAsync(key);
        await replaceFile(directory, keyPath, replacement);
        encrypted = replacement;
      }
      resetAttempts();
      return { ok: true };
    } catch { return { error: "secureStorage" }; }
    finally { changing = false; }
  }

  return { cached: () => cache, status, setKey, refresh };
}

module.exports = { openFxRefresh };
