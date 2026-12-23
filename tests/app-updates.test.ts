import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { startAppUpdates } from "../desktop/app-updates.cjs";

const release = { packaged: true, release: true, platform: "darwin", arch: "arm64" };
const mockUpdater = () => Object.assign(new EventEmitter(), {
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(),
});

afterEach(() => vi.useRealTimers());

test.each([
  { packaged: false }, { release: false }, { platform: "linux" }, { arch: "x64" },
])("skips builds outside the signed Apple Silicon release channel (%o)", (override) => {
  const updater = mockUpdater();
  expect(startAppUpdates({ updater, ...release, ...override })).toBeUndefined();
  expect(updater.setFeedURL).not.toHaveBeenCalled();
});

test("checks in the background and tolerates an unavailable connection", () => {
  vi.useFakeTimers();
  const updater = mockUpdater();
  const updates = startAppUpdates({ updater, ...release, startupDelay: 10, interval: 100 });
  expect(updater.setFeedURL).toHaveBeenCalledWith({
    url: "https://github.com/felipevlourenco/granary/releases/latest/download/Granary-macOS-arm64-updates.json",
    serverType: "json",
  });
  expect(updater.checkForUpdates).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  updater.emit("error", new Error("offline"));
  expect(updates?.status()).toBe("failed");
  vi.advanceTimersByTime(90);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  updater.emit("update-not-available");
  expect(updates?.status()).toBe("current");
  updates?.stop();
  vi.advanceTimersByTime(100);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
});

test("manual checks share the background updater and surface the staged update", () => {
  vi.useFakeTimers();
  const updater = mockUpdater();
  const onStatus = vi.fn();
  const updates = startAppUpdates({ updater, ...release, startupDelay: 10, interval: 100, onStatus });
  expect(updates?.status()).toBe("idle");
  updates?.check();
  updates?.check();
  updater.emit("update-available");
  expect(updates?.status()).toBe("downloading");
  vi.advanceTimersByTime(110);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  updater.emit("update-downloaded");
  expect(updates?.status()).toBe("ready");
  updates?.check();
  vi.advanceTimersByTime(200);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(onStatus.mock.calls.flat()).toEqual(["checking", "downloading", "ready"]);
  updates?.stop();
});

test("a failed manual check can be retried immediately", () => {
  vi.useFakeTimers();
  const updater = mockUpdater();
  updater.checkForUpdates.mockImplementationOnce(() => { throw new Error("unavailable"); });
  const updates = startAppUpdates({ updater, ...release });
  updates?.check();
  expect(updates?.status()).toBe("failed");
  updates?.check();
  expect(updates?.status()).toBe("checking");
  updater.emit("update-not-available");
  expect(updates?.status()).toBe("current");
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  updates?.stop();
});
