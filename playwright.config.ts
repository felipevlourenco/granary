import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 45_000,
  use: { actionTimeout: 10_000, trace: "retain-on-failure" },
});
