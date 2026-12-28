import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: [
    "./src/auth-schema.ts",
    "./src/app-schema.ts",
    "./src/invitations-schema.ts",
    "./src/seating-schema.ts",
    "./src/platform-schema.ts",
  ],
  out: "./migrations",
});
