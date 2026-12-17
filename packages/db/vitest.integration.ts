import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["packages/db/tests/*.integration.ts"], testTimeout: 30_000 }
});
