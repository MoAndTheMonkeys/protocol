import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { pageShell, sourceLinksOf } from "./build/pageShell.ts";

const RUNNING_API = process.env.PROTOCOL_API;
const APP_VERSION = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", ".");

export default defineConfig({
  plugins: [react(), pageShell(new URL("./", import.meta.url))],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION), ...sourceLinksOf(new URL("./", import.meta.url)) },
  server: {
    port: 5173,
    proxy: {
      "/api": RUNNING_API
        ? { target: RUNNING_API, changeOrigin: true, headers: { origin: RUNNING_API } }
        : { target: "http://localhost:8787" },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2022",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "rules", test: /packages[\\/]domain[\\/]/, tags: ["$initial"], priority: 2 },
            { name: "app", tags: ["$initial"], priority: 1 },
          ],
        },
      },
    },
  },
  test: { setupFiles: ["../../packages/domain/test/properties/report-errors.ts"] },
});
