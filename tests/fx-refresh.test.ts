import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { openFxRefresh } from "../desktop/fx-refresh.cjs";
import { openLocalProfile } from "../desktop/db-runtime";
import { getExchangeRates, getRatesUpdatedAt } from "../lib/domain/exchange-rates";
import { equivalentOf } from "../lib/exchange";

const minute = 60_000;
const day = 24 * 60 * minute;
const start = Date.parse("2030-01-21T06:00:00Z");
const apiKey = "synthetic-fx-key";
const rates = { BRL: 5.25, USD: 1.15 };
const fakeCiphertext = Buffer.from("opaque-storage-test-fixture");

// Stub the OS API in the headless test. The app supplies Electron's safeStorage.
const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (key: string) => {
    expect(key).toBe(apiKey);
    return fakeCiphertext;
  },
  decryptStringAsync: async (bytes: Buffer) => {
    expect(bytes).toEqual(fakeCiphertext);
    return { result: apiKey, shouldReEncrypt: false };
  },
};

function response(conversion_rates: unknown = rates, base_code = "EUR") {
  return Response.json({ result: "success", base_code, conversion_rates });
}

test("daily EUR refresh coalesces, backs off and keeps the last full pair offline", async () => {
  const directory = await mkdtemp(join(tmpdir(), "granary-fx-"));
  let time = start;
  const request = vi.fn<typeof fetch>();
  const open = () => openFxRefresh({ directory, safeStorage, request, now: () => time });
  try {
    let fx = await open();
    await fx.refresh();
    expect(request).not.toHaveBeenCalled();
    await expect(fx.setKey("bad/key")).resolves.toEqual({ error: "invalidKey" });
    await expect(fx.setKey(apiKey)).resolves.toEqual({ ok: true });
    const keyFile = join(directory, "key");
    expect(await readFile(keyFile)).toEqual(fakeCiphertext);
    if (process.platform !== "win32") expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    expect(fx.status()).toEqual({ configured: true, failure: undefined });

    request.mockResolvedValueOnce(response());
    await Promise.all([fx.refresh(), fx.refresh(), fx.refresh()]);
    const cached = { rates, fetchedAt: start };
    expect(fx.cached()).toEqual(cached);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "https://v6.exchangerate-api.com/v6/synthetic-fx-key/latest/EUR",
      expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }),
    );
    time = start + day - 1;
    fx = await open();
    await fx.refresh();
    expect(request).toHaveBeenCalledTimes(1);

    time++;
    request.mockRejectedValue(new Error("synthetic network offline"));
    await fx.refresh();
    expect(fx.status().failure).toBe("refreshFailed");
    expect(fx.cached()).toEqual(cached);
    time += 5 * minute - 1;
    await fx.refresh();
    expect(request).toHaveBeenCalledTimes(2);
    time++;
    await fx.refresh();
    time += 30 * minute;
    await fx.refresh();
    time += minute;
    await fx.refresh();
    expect(request).toHaveBeenCalledTimes(4);

    time = start + 2 * day;
    request.mockResolvedValueOnce(response({ BRL: 5.5 }));
    await fx.refresh();
    expect(fx.cached()).toEqual(cached);
    time += day;
    request.mockResolvedValueOnce(response(rates, "USD"));
    await fx.refresh();
    expect(fx.cached()).toEqual(cached);
    time += day;
    request.mockResolvedValueOnce(response({ BRL: 5.5, USD: 1.25 }));
    await fx.refresh();
    expect(fx.cached()).toEqual({ rates: { BRL: 5.5, USD: 1.25 }, fetchedAt: time });
    await expect(fx.setKey(null)).resolves.toEqual({ ok: true });
    await expect(readFile(keyFile)).rejects.toMatchObject({ code: "ENOENT" });
    fx = await open();
    await fx.refresh();
    expect(request).toHaveBeenCalledTimes(7);
    expect(fx.cached()?.rates).toEqual({ BRL: 5.5, USD: 1.25 });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("cached rates work in offline PGlite profiles and keep a newer restored pair", async () => {
  const directory = await mkdtemp(join(tmpdir(), "granary-fx-profiles-"));
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response());
  const open = (id: string) => openLocalProfile(join(directory, id, "db"), resolve("drizzle"), { id, name: "Synthetic profile", kind: "local" });
  const a = "b9c50e43-f923-4bdb-8699-2dcacbe08d17";
  const b = "a2361c2a-7308-498c-84bc-4004583fdb15";
  let profile: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const fx = await openFxRefresh({ directory: join(directory, "fx"), safeStorage, request, now: () => start });
    await fx.setKey(apiKey);
    await fx.refresh();
    const pair = fx.cached()!;

    profile = await open(a);
    expect(await getExchangeRates(profile.db, profile.userId)).toEqual({});
    expect(await profile.applyRates(pair)).toBe(true);
    await profile.close();

    profile = await open(b);
    expect(await getExchangeRates(profile.db, profile.userId)).toEqual({});
    const newer = { rates: { BRL: 6, USD: 1.25 }, fetchedAt: start + 1 };
    await profile.applyRates(newer);
    expect(await profile.applyRates(pair)).toBe(false);
    expect(await getExchangeRates(profile.db, profile.userId)).toEqual(newer.rates);
    await profile.close();

    // A restart while offline keeps both the downloaded cache and the profile rows.
    request.mockRejectedValue(new Error("synthetic network offline"));
    const restarted = await openFxRefresh({ directory: join(directory, "fx"), safeStorage, request, now: () => start + day });
    await restarted.refresh();
    expect(restarted.cached()).toEqual(pair);
    profile = await open(a);
    const saved = await getExchangeRates(profile.db, profile.userId);
    expect(saved).toEqual(rates);
    expect(await getRatesUpdatedAt(profile.db, profile.userId)).toEqual(new Date(start));
    expect(equivalentOf([{ currency: "BRL", cents: 525 }, { currency: "USD", cents: 115 }], saved))
      .toEqual({ cents: 200, missing: [] });
  } finally {
    await profile?.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
