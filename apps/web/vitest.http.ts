import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["apps/web/tests/*.http.ts"], hookTimeout: 30000, testTimeout: 15000 }
});
