import { defineConfig, devices } from "@playwright/test";

const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.e2e.ts",
  workers: 1,
  reporter: "list",
  outputDir: "output/playwright/test-results",
  use: {
    ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 },
    ...(channel ? { channel } : {}), screenshot: "only-on-failure", trace: "retain-on-failure"
  }
});
