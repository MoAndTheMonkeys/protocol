import { sender } from "../src/routes/sender.ts";
import { migratedDb, type Ran, type RawDb } from "./standInD1.ts";
import { adminApp, SHEET_ADMIN, sheetCaller } from "./adminApp.ts";

export const ORG = "org_answers";
export const EV = "ev_answers";
export const answers = `/api/events/${EV}/answer-imports`;
export const phone = (n: number) => `05209${String(n).padStart(5, "0")}`;

export function answersSetup(ran?: Ran[]) {
  const { raw, db, hooks, binding } = migratedDb(ran);
  const now = Date.now();
  raw.exec(
    `INSERT INTO organization (id, name, slug, created_at) VALUES ('${ORG}', 'جهة تجريبية', 'answers-org', ${now}), ('org_other', 'جهة أخرى', 'answers-other', ${now})`,
  );
  raw.exec(`INSERT INTO event (id, org_id, name_ar, created_at, updated_at) VALUES ('${EV}', '${ORG}', 'حفل تجريبي', ${now}, ${now}),
    ('ev_side', '${ORG}', 'حفل جانبي', ${now}, ${now}), ('ev_other', 'org_other', 'حفل آخر', ${now}, ${now})`);
  const app = adminApp(db, ORG, SHEET_ADMIN);
  app.route("/api", sender);
  const call = sheetCaller(app, "local-answers-test-binding");
  return { raw, db, hooks, binding, call, app };
}

export function addGuests(raw: RawDb, n: number, eventId = EV, orgId = ORG, prefix = "g") {
  const add = raw.prepare(`INSERT INTO guest (id, org_id, event_id, name, name_key, phone, status, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'not_called', 1, 1, 1)`);
  raw.exec("BEGIN");
  for (let i = 1; i <= n; i++) add.run(`${prefix}${i}`, orgId, eventId, `ضيف قياس ${i}`, `ضيف قياس ${i}`, phone(i));
  raw.exec("COMMIT");
}

export const count = (raw: RawDb, q: string, ...p: unknown[]) => Number((raw.prepare(q).get(...p) as Record<string, unknown>)["n"]);
