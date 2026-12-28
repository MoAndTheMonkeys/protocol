import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, enrolAuthenticator, localBase, signUp } from "./lib/local.cjs";
import { ACCOUNTS, DEMO_EVENT, demoSql } from "./lib/demo.mjs";
import { riyadhDay } from "../packages/domain/src/index.ts";

const TO_TRY_OUT = process.argv.includes("--to-try-out");
const [address, PERSIST, ENV] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const BASE = localBase(
  address,
  "node scripts/demo-local-seed.mjs <local Worker address> <its --persist-to folder> [Wrangler environment] [--to-try-out]",
);
if (!PERSIST) throw new Error("the Worker's --persist-to folder is required");

const API_DIR = fileURLToPath(new URL("../apps/api/", import.meta.url));
const WRANGLER = join(API_DIR, "node_modules", "wrangler", "bin", "wrangler.js");

const accounts = {};
const sessions = {};
for (const a of ACCOUNTS) {
  sessions[a.key] = new Client(BASE);
  const { email, password } = await signUp(sessions[a.key], a.email, a.name);
  accounts[a.key] = { email, password };
}

const { sql } = TO_TRY_OUT ? demoSql({ weddingDate: riyadhDay(Date.now()) }) : demoSql({ invitations: true });
const dir = mkdtempSync(join(tmpdir(), "protocol-demo-local-"));
try {
  writeFileSync(join(dir, "seed.sql"), sql, "utf8");
  const r = spawnSync(
    process.execPath,
    [WRANGLER, "d1", "execute", "DB", ...(ENV ? ["--env", ENV] : []), "--local", "--persist-to", PERSIST, "--file", join(dir, "seed.sql")],
    { cwd: API_DIR, encoding: "utf8", env: { ...process.env, CI: "1" } },
  );
  if (r.status !== 0) throw new Error(`loading the demo data failed: ${(r.stderr || r.stdout).slice(-400)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const uri = await enrolAuthenticator(sessions.admin, accounts.admin.password);
accounts.admin.totp = new URL(uri).searchParams.get("secret");

async function seatTheWedding(admin) {
  const event = `/api/events/${DEMO_EVENT}`;
  const TABLES = 15;
  const SEATS = 10;
  const { hall } = await admin.ok("POST", `${event}/halls`, {
    name: "القاعة الكبرى",
    nameEn: "Main hall",
    tables: { count: TABLES, seats: SEATS, word: "طاولة", firstNo: 1, numbered: true },
  });
  const [session] = (await admin.ok("GET", `${event}/halls`)).sessions;
  const { guests } = await admin.ok("GET", `${event}/guests`);
  const coming = guests.filter((g) => g.status === "confirmed" && g.sessionId === session.id);
  const LEFT_WITHOUT_A_SEAT = 5;
  const tables = hall.zones.map((zone) => ({ zoneId: zone.id, free: SEATS, items: [] }));
  for (const guest of coming.slice(0, -LEFT_WITHOUT_A_SEAT)) {
    const table = tables.find((x) => x.free >= guest.seats);
    if (!table) break;
    table.free -= guest.seats;
    table.items.push({ guestId: guest.id, version: 0 });
  }
  for (const { zoneId, items } of tables.filter((x) => x.items.length))
    await admin.ok("POST", `${event}/seating/place`, { sessionId: session.id, zoneId, items });
}

if (TO_TRY_OUT) {
  await sessions.admin.ok("PUT", "/api/channels/whatsapp", { provider: "fake", mode: "sandbox" });
  await sessions.admin.ok("PUT", "/api/channels/email", { provider: "fake", senderName: "جهة تجريبية" });
  await seatTheWedding(sessions.admin);
}

process.stdout.write(JSON.stringify({ base: BASE, accounts }) + "\n");
