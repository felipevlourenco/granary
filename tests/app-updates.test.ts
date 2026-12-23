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
  const stop = startAppUpdates({ updater, ...release, startupDelay: 10, interval: 100 });
  expect(updater.setFeedURL).toHaveBeenCalledWith({
    url: "https://github.com/felipevlourenco/granary/releases/latest/download/Granary-macOS-arm64-updates.json",
    serverType: "json",
  });
  expect(updater.checkForUpdates).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  updater.emit("error", new Error("offline"));
  vi.advanceTimersByTime(90);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  updater.emit("update-not-available");
  stop?.();
  vi.advanceTimersByTime(100);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
});

test("keeps a download in progress and leaves a staged update for normal quit", () => {
  vi.useFakeTimers();
  const updater = mockUpdater();
  const stop = startAppUpdates({ updater, ...release, startupDelay: 10, interval: 100 });
  vi.advanceTimersByTime(110);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  updater.emit("update-downloaded");
  vi.advanceTimersByTime(200);
  expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  stop?.();
});
