import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { setupFiles: ["./test/properties/report-errors.ts"], testTimeout: 30_000 },
});
