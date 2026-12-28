const SHARED_NUMBER = {
  WHATSAPP_PLATFORM_PROVIDER: "fake",
  WHATSAPP_PLATFORM_VERIFY_TOKEN: "{verifyToken}",
  WHATSAPP_PLATFORM_APP_SECRET: "{appSecret}",
  WHATSAPP_PLATFORM_DISPLAY_NUMBER: "0520998999",
};
const SHARED_NUMBER_ENV = { PW_VERIFY_TOKEN: "{verifyToken}", PW_APP_SECRET: "{appSecret}" };
const SET_CLOCK = { AUTO_CLOCK_TEST: "1" };
const FAKE_AI = { SMART_IMPORT_FAKE: "1" };
const ASSISTANT_SET_UP = { ANTHROPIC_API_KEY: "placeholder-not-a-key" };
const CONSOLE_TEAM = {
  PLATFORM_OWNERS: "owner@console-check.test,unverified-owner@console-check.test",
  SUPPORT_STAFF: "support@console-check.test",
};
const FOUR = [
  ["chromium", "ar"],
  ["chromium", "en"],
  ["webkit", "ar"],
  ["webkit", "en"],
];
const CORE_PROFILES = "webkit-ar,chromium-en";

const seeded = (script, ...args) => ({ script, args: ["{base}", ...args] });
const out = [{ args: ["{out}"] }];
const base = [{ args: ["{base}"] }];
const demoEnv = (seed) => ({ TOTP: seed.accounts.admin.totp });
const lines = (...values) => values.join("\n") + "\n";

const screen = (id, feature, script, seedScript, more = {}) => ({
  id,
  feature,
  kind: "browser",
  script,
  seed: seeded(seedScript),
  stdin: "seed",
  runs: out,
  ...more,
});
const api = (id, feature, script, more = {}) => ({ id, feature, kind: "api", script, runs: base, set: "main", ...more });

export const CHECKS = [
  api("core-api", "sign-in", "core-check.mjs", { worker: { vars: ASSISTANT_SET_UP } }),
  api("smoke", "sign-in", "smoke.mjs"),
  {
    id: "core-ui",
    feature: "sign-in",
    kind: "browser",
    script: "ui-core.cjs",
    seed: seeded("core-ui-seed.mjs"),
    stdin: "seed",
    runs: out,
    env: { BASE: "{base}" },
    worker: { vars: ASSISTANT_SET_UP },
    set: "core",
  },
  api("setup-api", "setup", "setup-check.mjs"),
  { id: "setup-ui", set: "main", feature: "setup", kind: "browser", script: "ui-setup.cjs", runs: out, env: { BASE: "{base}" } },
  {
    id: "firstrun-team-ui",
    feature: "setup",
    kind: "browser",
    script: "ui-firstrun-team.cjs",
    runs: [{ args: ["{out}", "{base}"] }],
    worker: { vars: { PLATFORM_OWNERS: "owner@console-check.test" } },
  },
  screen("settings-ui", "setup", "ui-settings.cjs", "settings-ui-seed.mjs"),

  screen("shell-home-ui", "home", "ui-shell-home.cjs", "shell-home-ui-seed.mjs", { minutes: 30 }),
  api("event-access-api", "team-access", "event-access-check.mjs"),
  api("invariants-api", "invariants", "invariants-check.mjs", { minutes: 10 }),
  screen("event-access-ui", "team-access", "ui-event-access.cjs", "event-access-ui-seed.mjs", { set: "main" }),
  screen("access-followup-ui", "team-access", "ui-access-followup.cjs", "event-access-ui-seed.mjs"),

  api("polish-api", "events", "polish-check.mjs"),
  {
    id: "polish-ui",
    feature: "events",
    kind: "browser",
    script: "ui-polish.cjs",
    runs: out,
    env: { BASE: "{base}" },
    worker: { vars: { PLATFORM_OWNERS: "owner@polish-check.test", ...ASSISTANT_SET_UP } },
  },
  screen("events-people-ui", "events", "ui-events-people.cjs", "events-people-ui-seed.mjs", {
    set: "main",
    runs: FOUR.map(([engine, lang]) => ({ label: `${engine}-${lang}`, args: ["{out}", engine, lang], reseed: true })),
  }),
  {
    id: "purge-ui",
    set: "main",
    feature: "events",
    kind: "browser",
    script: "ui-purge.cjs",
    runs: FOUR.map(([engine, lang]) => ({ label: `${engine}-${lang}`, args: ["{out}", engine, lang] })),
    env: { BASE: "{base}" },
  },
  screen("guest-list-ui", "guest-list", "ui-guest-list.cjs", "guest-list-ui-seed.mjs", {
    set: "core",
    coreEnv: { ONLY: CORE_PROFILES },
  }),
  screen("guests-more-ui", "guest-list", "ui-guests-more.cjs", "guest-list-ui-seed.mjs", {
    seed: seeded("guest-list-ui-seed.mjs", "allotment"),
  }),
  {
    id: "guests-work-ui",
    set: "main",
    feature: "guest-list",
    kind: "browser",
    script: "ui-guests-work.cjs",
    seed: "demo",
    stdin: "seed",
    runs: out,
  },
  screen("guests-speed-ui", "guest-list", "ui-guests-speed.cjs", "big-lists-ui-seed.mjs"),
  screen("known-fixes-ui", "closed-events", "ui-known-fixes.cjs", "known-fixes-ui-seed.mjs", { set: "main" }),
  screen("closed-controls-ui", "closed-events", "ui-closed-controls.cjs", "known-fixes-ui-seed.mjs", { minutes: 30 }),
  screen("late-close-ui", "closed-events", "ui-late-close.cjs", "late-close-ui-seed.mjs", {
    worker: { vars: { ...ASSISTANT_SET_UP, ...FAKE_AI } },
    minutes: 30,
  }),
  {
    id: "gallery-ui",
    set: "main",
    feature: "design",
    kind: "browser",
    script: "ui-gallery.cjs",
    worker: { env: "staging" },
    seed: "demo",
    stdin: "seed",
    runs: out,
  },
  {
    id: "conflict-ui",
    set: "main",
    feature: "demo",
    kind: "browser",
    script: "ui-conflict.cjs",
    seed: "demo",
    stdin: (seed) => lines(seed.accounts.admin.password, seed.accounts.coordinator.password),
    runs: out,
    env: (seed) => ({ BASE: "{base}", ...demoEnv(seed) }),
  },
  {
    id: "demo-api",
    set: "main",
    feature: "demo",
    kind: "api",
    script: "demo-check.mjs",
    seed: "demo",
    runs: base,
    env: (seed) => ({
      DEMO_ADMIN_PASSWORD: seed.accounts.admin.password,
      DEMO_MANAGER_PASSWORD: seed.accounts.manager.password,
      DEMO_COORDINATOR_PASSWORD: seed.accounts.coordinator.password,
      DEMO_DOOR_PASSWORD: seed.accounts.door.password,
      DEMO_CLIENT_PASSWORD: seed.accounts.client.password,
      ...demoEnv(seed),
    }),
  },

  api("import-polish-api", "import", "import-polish-check.mjs"),
  {
    id: "import-polish-ui",
    feature: "import",
    kind: "browser",
    script: "ui-import-polish.cjs",
    runs: out,
    env: { BASE: "{base}" },
    worker: { vars: FAKE_AI },
    minutes: 40,
  },
  screen("import-ui", "import", "ui-import.cjs", "sender-ui-seed.mjs", { set: "core" }),
  screen("import-more-ui", "import", "ui-import-more.cjs", "sender-ui-seed.mjs"),
  screen("big-writes-ui", "import", "ui-big-writes.cjs", "sender-ui-seed.mjs", { set: "main" }),
  screen("big-lists-ui", "import", "ui-big-lists.cjs", "big-lists-ui-seed.mjs", { env: { RUNS: "1" } }),
  api("smart-import-api", "import", "smart-import-check.mjs", { worker: { vars: FAKE_AI } }),
  {
    id: "smart-import-ui",
    set: "main",
    feature: "import",
    kind: "browser",
    script: "ui-smart-import.cjs",
    prepare: [["smart-import-proof.mjs", "build", "{scratch}/sheets"]],
    runs: [{ args: ["{out}", "{scratch}/sheets/grouped-sheet.xlsx"] }],
    env: { BASE: "{base}" },
    worker: { vars: FAKE_AI },
  },
  api("people-api", "people", "people-check.mjs"),
  {
    id: "people-backfill",
    set: "main",
    feature: "people",
    kind: "api",
    script: "people-backfill-check.mjs",
    runs: [{ args: ["{scratch}/backfill"] }],
    worker: false,
  },
  screen("people-ui", "people", "ui-people.cjs", "people-ui-seed.mjs", { set: "main" }),

  {
    id: "invitations-api",
    set: "main",
    feature: "invitations",
    kind: "api",
    script: "invitations-check.mjs",
    seed: "demo",
    runs: base,
    worker: { env: "staging" },
    env: (seed) => ({
      ADMIN_EMAIL: seed.accounts.admin.email,
      ADMIN_PASSWORD: seed.accounts.admin.password,
      COORD_EMAIL: seed.accounts.coordinator.email,
      COORD_PASSWORD: seed.accounts.coordinator.password,
      CLIENT_EMAIL: seed.accounts.client.email,
      CLIENT_PASSWORD: seed.accounts.client.password,
      ...demoEnv(seed),
    }),
  },
  {
    id: "invitations-ui",
    feature: "invitations",
    kind: "browser",
    script: "ui-invitations.cjs",
    seed: "demo",
    stdin: (seed) =>
      lines(seed.accounts.admin.email, seed.accounts.admin.password, seed.accounts.coordinator.email, seed.accounts.coordinator.password),
    runs: out,
    worker: { env: "staging" },
    env: (seed) => ({ BASE: "{base}", ...demoEnv(seed) }),
    set: "core",
  },
  screen("invitations-more-ui", "invitations", "ui-invitations-more.cjs", "auto-ui-seed.mjs", { worker: { env: "staging" } }),
  api("auto-invite-api", "invitations", "auto-invite-check.mjs", {
    worker: { env: "staging", vars: { ...SET_CLOCK, ...SHARED_NUMBER } },
  }),
  screen("auto-ui", "invitations", "ui-auto.cjs", "auto-ui-seed.mjs", { set: "main", worker: { env: "staging" } }),
  api("sender-api", "outside-sender", "sender-roundtrip-check.mjs"),
  screen("sender-ui", "outside-sender", "ui-sender.cjs", "sender-ui-seed.mjs", { set: "main" }),
  api("platform-whatsapp-api", "shared-whatsapp", "platform-whatsapp-check.mjs", {
    worker: {
      env: "staging",
      vars: { PLATFORM_OWNERS: "owner@platform-check.test", SUPPORT_STAFF: "support@platform-check.test", ...SHARED_NUMBER },
    },
    env: SHARED_NUMBER_ENV,
  }),
  screen("platform-whatsapp-ui", "shared-whatsapp", "ui-platform-whatsapp.cjs", "platform-whatsapp-ui-seed.mjs", {
    set: "main",
    worker: { env: "staging", vars: { PLATFORM_OWNERS: "owner@platform-ui.test", ...SHARED_NUMBER } },
  }),
  api("whatsapp-held-api", "shared-whatsapp", "whatsapp-held-check.mjs", {
    worker: { env: "staging", vars: { ...SET_CLOCK, ...SHARED_NUMBER } },
    env: SHARED_NUMBER_ENV,
  }),
  screen("whatsapp-held-ui", "shared-whatsapp", "ui-whatsapp-held.cjs", "whatsapp-held-ui-seed.mjs", {
    set: "main",
    worker: { env: "staging", vars: { ...SET_CLOCK, ...SHARED_NUMBER } },
    seedEnv: SHARED_NUMBER_ENV,
  }),

  api("seating-api", "door-seating", "seating-check.mjs"),
  screen("seating-ui", "door-seating", "ui-seating.cjs", "seating-ui-seed.mjs", { minutes: 30 }),
  screen("door-seating-ui", "door-seating", "ui-door-seating.cjs", "door-seating-ui-seed.mjs", {
    set: "core",
    coreEnv: { ONLY: CORE_PROFILES },
  }),
  api("tables-api", "halls", "tables-check.mjs", { minutes: 30 }),
  screen("tables-ui", "halls", "ui-tables.cjs", "tables-ui-seed.mjs", { minutes: 40 }),
  screen("halls-drafts-ui", "halls", "ui-halls-drafts.cjs", "event-access-ui-seed.mjs", { minutes: 30 }),

  api("console-api", "console", "console-check.mjs", { worker: { vars: CONSOLE_TEAM } }),
  {
    id: "console-ui",
    set: "main",
    feature: "console",
    kind: "browser",
    script: "ui-console.cjs",
    runs: [{ args: ["{out}", "{base}"] }],
    worker: { vars: CONSOLE_TEAM },
  },
  {
    id: "chat-scroll-ui",
    set: "main",
    feature: "console",
    kind: "browser",
    script: "ui-chat-scroll.cjs",
    runs: ["chromium", "webkit"].map((engine) => ({ label: engine, args: ["{out}", engine, "{base}"] })),
    worker: { vars: { SUPPORT_STAFF: "support@chat-scroll.test" } },
  },
  {
    id: "walkthrough-ui",
    feature: "demo",
    kind: "browser",
    script: "ui-walkthrough.cjs",
    seed: "demo",
    prepare: [["seed-demo.mjs", "sheet", "{scratch}/demo"]],
    stdin: (seed) => lines(...["admin", "coordinator", "coordinator2", "client"].map((k) => seed.accounts[k].password)),
    runs: [{ args: ["{out}", "{scratch}/demo/messy-guest-list-demo.xlsx", "{scratch}/demo/demo-client-logo.svg"] }],
    env: (seed) => ({ BASE: "{base}", ...demoEnv(seed) }),
  },

  screen("design-ui", "design", "ui-design.cjs", "design-ui-seed.mjs", {
    worker: { vars: { PLATFORM_OWNERS: "design-owner@check.example" } },
  }),
  screen("design-more-ui", "design", "ui-design-more.cjs", "design-more-ui-seed.mjs"),
];

export const FEATURES = [...new Set(CHECKS.map((c) => c.feature))];
