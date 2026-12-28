import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const PREBUNDLED_DEPENDENCIES = [
  "@anthropic-ai/sdk",
  "@better-auth/drizzle-adapter",
  "@sentry/cloudflare",
  "better-auth",
  "better-auth/api",
  "better-auth/cookies",
  "better-auth/crypto",
  "better-auth/plugins",
  "better-auth/plugins/access",
  "better-auth/plugins/organization/access",
  "drizzle-orm",
  "drizzle-orm/d1",
  "drizzle-orm/sqlite-core",
  "fast-check",
  "hono",
  "hono/factory",
  "hono/secure-headers",
];

export default defineConfig({
  resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("./test/stubs/cloudflare-workers.ts", import.meta.url)) } },
  test: {
    setupFiles: ["../../packages/domain/test/properties/report-errors.ts"],
    testTimeout: 60_000,
    deps: { optimizer: { ssr: { enabled: true, include: PREBUNDLED_DEPENDENCIES } } },
  },
});
