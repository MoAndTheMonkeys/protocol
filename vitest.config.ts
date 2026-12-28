import { configDefaults, defineConfig } from "vitest/config";

const GENERATED_SUITES = ["test/invariants-*.test.ts", "test/models-*.test.ts"];

export default defineConfig({
  test: {
    projects: [
      "packages/domain",
      "apps/web",
      {
        extends: "./apps/api/vitest.config.ts",
        test: { name: "api", root: "./apps/api", exclude: [...configDefaults.exclude, ...GENERATED_SUITES] },
      },
      { extends: "./apps/api/vitest.config.ts", test: { name: "api-generated", root: "./apps/api", include: GENERATED_SUITES } },
    ],
  },
});
