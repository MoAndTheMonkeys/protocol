import { describe, expect, it, vi } from "vitest";
import { imports } from "../src/routes/imports.ts";
import { guests } from "../src/routes/guests.ts";
import { library } from "../src/routes/library.ts";
import { people } from "../src/routes/people.ts";
import { publicRoutes } from "../src/routes/public.ts";
import { sender } from "../src/routes/sender.ts";
import { sha256Hex } from "../src/secrets.ts";
import { migratedDb, type Ran, type RawDb } from "./standInD1.ts";
import { adminApp, SHEET_ADMIN, sheetCaller } from "./adminApp.ts";

const ORG = "org_t";
const EV = "ev_t";

function setup(ran?: Ran[]) {
  const { raw, db, hooks } = migratedDb(ran);
  const now = Date.now();
  raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('${ORG}', 'جهة تجريبية', 'test-org', ${now})`);
  raw.exec(`INSERT INTO event (id, org_id, name_ar, created_at, updated_at) VALUES ('${EV}', '${ORG}', 'حفل تجريبي', ${now}, ${now})`);
  const app = adminApp(db, ORG, SHEET_ADMIN);
  app.route("/api", imports);
  app.route("/api", guests);
  app.route("/api", library);
  app.route("/api", people);
  app.route("/api", sender);
  app.route("/api", publicRoutes);
  const call = sheetCaller(app, "local-import-test-binding");
  return { raw, db, call, hooks };
}

const count = (raw: RawDb, q: string) => Number((raw.prepare(q).get() as Record<string, unknown>)["n"]);
const row = (name: string, details?: Record<string, unknown>) => ({
  name,
  status: "not_called",
  seats: 1,
  ...(details ? { details } : {}),
});
const named = (rows: unknown[], label: string, ref = "new:1") => ({
  fileName: "ضيوف.xlsx",
  mapping: { الاسم: "name", العمود: `detail:${ref}` },
  rows,
  summary: {},
  namedDetails: [{ ref, label }],
});
const detailId = (raw: RawDb, label: string) =>
  (raw.prepare("SELECT id FROM guest_detail WHERE label_ar = ?").get(label) as { id: string } | undefined)?.id;
const enabled = (raw: RawDb, id: string) =>
  (raw.prepare("SELECT enabled FROM event_detail WHERE event_id = ? AND detail_id = ?").get(EV, id) as { enabled: number } | undefined)
    ?.enabled === 1;

const fixtureRows = (n = 3000) => Array.from({ length: n }, (_, i) => row(`Fixture ${i}`));
const writeCount = (ran: Ran[]) =>
  ran.filter(({ sql }) => ["insert ", "update "].some((verb) => sql.trimStart().toLowerCase().startsWith(verb))).length;

describe("large guest writes", () => {
  it("imports and undoes 3,000 linked guests in bounded batches", async () => {
    const ran: Ran[] = [];
    const { raw, call, hooks } = setup(ran);
    const path = `/api/events/${EV}/import`;
    const body = { jobId: crypto.randomUUID(), rows: fixtureRows() };
    expect(await call("POST", path, body)).toMatchObject({ status: 201, data: { added: 3000 } });
    expect(count(raw, "SELECT count(*) AS n FROM guest JOIN person ON guest.person_id = person.id")).toBe(3000);
    expect(hooks.batches).toBe(1);
    expect(writeCount(ran)).toBeLessThanOrEqual(30);

    ran.length = 0;
    expect(await call("POST", `/api/imports/${body.jobId}/undo`)).toMatchObject({ status: 200, data: { removed: 3000, kept: 0 } });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(0);
    expect(hooks.batches).toBe(2);
    expect(writeCount(ran)).toBeLessThanOrEqual(6);
    expect(await call("POST", path, body)).toMatchObject({
      status: 200,
      data: { jobId: body.jobId, added: 3000, undoneAt: expect.any(Number) },
    });
    expect(hooks.batches).toBe(2);
  });

  it("copies 3,000 guests with their original person links in one bounded batch", async () => {
    const ran: Ran[] = [];
    const { raw, call, hooks } = setup(ran);
    raw.exec(`INSERT INTO event (id, org_id, name_ar) VALUES ('source', '${ORG}', 'Fixture source')`);
    expect((await call("POST", "/api/events/source/import", { rows: fixtureRows() })).data.added).toBe(3000);
    ran.length = 0;
    expect(await call("POST", `/api/events/${EV}/copy`, { sourceEventId: "source", who: "all", commit: true })).toMatchObject({
      status: 201,
      data: { added: 3000 },
    });
    expect(
      count(
        raw,
        `SELECT count(*) AS n FROM guest a JOIN guest b ON a.person_id = b.person_id
      WHERE a.event_id = '${EV}' AND b.event_id = 'source'`,
      ),
    ).toBe(3000);
    expect(hooks.batches).toBe(2);
    expect(writeCount(ran)).toBeLessThanOrEqual(30);
  });

  it("fills blank fields for 3,000 known directory people in the import batch", async () => {
    const ran: Ran[] = [];
    const { raw, call } = setup(ran);
    raw.exec(`INSERT INTO event (id, org_id, name_ar) VALUES ('source', '${ORG}', 'Fixture source')`);
    const guests = fixtureRows().map((g, i) => ({ ...g, phone: `052${String(i).padStart(7, "0")}` }));
    expect((await call("POST", "/api/events/source/import", { rows: guests })).data.added).toBe(3000);
    ran.length = 0;
    expect(
      await call("POST", `/api/events/${EV}/import`, { rows: guests.map((g) => ({ ...g, entity: "Fixture organisation" })) }),
    ).toMatchObject({ status: 201, data: { added: 3000, knownPeople: 3000 } });
    expect(count(raw, "SELECT count(*) AS n FROM person WHERE entity IS NOT NULL AND version = 2")).toBe(3000);
    expect(writeCount(ran)).toBeLessThanOrEqual(30);
  });

  it("backfills up to 2,000 guests from a 3,000-row legacy list in one bounded batch", async () => {
    const ran: Ran[] = [];
    const { raw, call, hooks } = setup(ran);
    raw.exec(`WITH RECURSIVE fixture(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM fixture WHERE n < 3000)
      INSERT INTO guest (id, org_id, event_id, name, name_key)
      SELECT 'g' || n, '${ORG}', '${EV}', 'Fixture ' || n, 'fixture ' || n FROM fixture`);
    expect((await call("GET", "/api/people")).status).toBe(200);
    expect(count(raw, "SELECT count(*) AS n FROM guest JOIN person ON guest.person_id = person.id")).toBe(2000);
    expect(hooks.batches).toBe(1);
    expect(writeCount(ran)).toBeLessThanOrEqual(30);
  });

  it("edits a person's 3,000 open event rows and writes their history in one bounded batch", async () => {
    const ran: Ran[] = [];
    const { raw, call, hooks } = setup(ran);
    raw.exec(`INSERT INTO person (id, org_id, name, name_key) VALUES ('p', '${ORG}', 'Fixture', 'fixture');
      WITH RECURSIVE fixture(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM fixture WHERE n < 3000)
      INSERT INTO event (id, org_id, name_ar) SELECT 'e' || n, '${ORG}', 'Fixture event' FROM fixture;
      INSERT INTO guest (id, org_id, event_id, name, name_key, person_id)
      SELECT id, org_id, id, 'Fixture', 'fixture', 'p' FROM event WHERE id != '${EV}'`);
    expect(
      await call("PATCH", "/api/people/p", { version: 1, changes: { name: "Updated fixture", entity: "Fixture organisation" } }),
    ).toMatchObject({ status: 200, data: { applied: 3000 } });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE name_key = 'updated fixture' AND version = 2")).toBe(3000);
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'update'")).toBe(6000);
    expect(hooks.batches).toBe(1);
    expect(writeCount(ran)).toBeLessThanOrEqual(30);
  });
});

describe("import review and recovery", () => {
  const path = `/api/events/${EV}/import`;
  const report = `/api/events/${EV}/imports`;

  it("rejects two overlong names without writing a guest under their shared prefix", async () => {
    const { call, raw } = setup();
    const prefix = "A".repeat(200);
    const saved = await call("POST", path, { rows: [row(`${prefix} One`), row(`${prefix} Two`), row(prefix)] });
    expect(saved.data).toMatchObject({
      added: 1,
      skipped: [
        { index: 0, error: "name_too_long" },
        { index: 1, error: "name_too_long" },
      ],
    });
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(1);
  });

  it("restores the saved report and undo state, with counts based on what landed", async () => {
    const { call, raw } = setup();
    const person = row("Invented Fixture");
    const saved = await call("POST", path, { rows: [person, person], summary: { read: 3, new: 2, invalid: 1 } });
    const latest = await call("GET", report);
    expect(latest.status).toBe(200);
    expect(latest.data.report).toMatchObject({
      jobId: saved.data.jobId,
      added: 1,
      undoneAt: null,
      summary: { read: 3, new: 1, invalid: 1, duplicate: 1 },
      skipped: [{ index: 1, error: "duplicate" }],
    });
    expect((await call("POST", `/api/imports/${saved.data.jobId}/undo`, {})).data.removed).toBe(1);
    expect((await call("GET", report)).data.report.undoneAt).toEqual(expect.any(Number));
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(0);
  });

  it("an undo keeps every guest whose invitation is out or on its way by the time it writes, and their link still opens", async () => {
    const { call, raw, hooks } = setup();
    const invited = ["open link", "prepared", "queued", "sending", "sent"];
    const rows = [...invited, "failed", "stopped link", "not invited"].map((name) => row(name));
    const saved = await call("POST", path, { rows });
    const link = "invented-link-of-one-guest";
    const hash = await sha256Hex(link);
    hooks.beforeBatch = () =>
      raw.exec(`INSERT INTO message (id, org_id, event_id, guest_id, channel, kind, state)
          SELECT id, org_id, event_id, id, 'whatsapp', 'invitation', name FROM guest
          WHERE name IN ('prepared', 'queued', 'sending', 'sent', 'failed');
        INSERT INTO answer_token (id, org_id, event_id, guest_id, token_hash, revoked_at)
          SELECT id, org_id, event_id, id, iif(name = 'open link', '${hash}', name), iif(name = 'open link', NULL, 1) FROM guest
          WHERE name IN ('open link', 'stopped link')`);
    expect((await call("POST", `/api/imports/${saved.data.jobId}/undo`, {})).data).toMatchObject({ removed: 3, kept: 5 });
    const left = raw.prepare("SELECT name FROM guest WHERE deleted_at IS NULL ORDER BY name").all();
    expect(left.map((g) => g.name)).toEqual(invited);
    expect((await call("GET", `/api/answer/${link}`)).status).toBe(200);
  });

  it("recovers the exact lost reply, even after another import, and replays concurrent submissions once", async () => {
    const { call, raw, hooks } = setup();
    const jobId = crypto.randomUUID();
    const body = { jobId, rows: [row("Invented First")] };
    hooks.beforeBatch = async () => {
      expect((await call("POST", path, body)).status).toBe(201);
    };
    const retry = await call("POST", path, body);
    expect(retry.data).toMatchObject({ jobId, added: 1 });
    await call("POST", path, { rows: [row("Invented Second")] });
    const recovered = await call("GET", `${report}?jobId=${jobId}`);
    expect(recovered.data.report).toMatchObject({ jobId, added: 1, undoneAt: null });
    expect(count(raw, "SELECT count(*) AS n FROM import_job")).toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'import'")).toBe(2);
    expect((await call("GET", `${report}?jobId=${crypto.randomUUID()}`)).data.report).toBeNull();
  });

  it("refuses an already saved job ID when the caller changes the mapping or the rows", async () => {
    const { call, raw } = setup();
    const body = { jobId: crypto.randomUUID(), mapping: { Name: "name" }, rows: [row("Invented Original")] };
    expect((await call("POST", path, body)).status).toBe(201);
    for (const changed of [
      { ...body, mapping: { Other: "name" } },
      { ...body, rows: [row("Invented Replacement")] },
    ]) {
      expect(await call("POST", path, changed)).toMatchObject({ status: 409, data: { error: "import_payload_changed" } });
    }
    expect((await call("POST", path, body)).data).toMatchObject({ jobId: body.jobId, added: 1 });
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(1);
  });

  it("refuses a different payload when the original takes the same job ID during the write", async () => {
    const { call, raw, hooks } = setup();
    const jobId = crypto.randomUUID();
    hooks.beforeBatch = async () => {
      expect((await call("POST", path, { jobId, rows: [row("Invented Original")] })).status).toBe(201);
    };
    const replacement = await call("POST", path, { jobId, rows: [row("Invented Replacement")] });
    expect(replacement).toMatchObject({ status: 409, data: { error: "import_payload_changed" } });
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM import_job")).toBe(1);
  });

  it("reads older sheet jobs and leaves out copies and other users' jobs", async () => {
    const { call, raw } = setup();
    raw.exec(`INSERT INTO import_job (id, org_id, event_id, created_by, created_at, summary)
      VALUES ('sheet', '${ORG}', '${EV}', 'u_admin', 1, '{"read":4,"new":3,"added":2,"invalid":1,"skippedOnServer":1}'),
             ('copy', '${ORG}', '${EV}', 'u_admin', 2, '{"added":1,"copyFrom":"source"}'),
             ('other', '${ORG}', '${EV}', 'u_other', 3, '{"added":9}')`);
    expect((await call("GET", report)).data.report).toMatchObject({
      jobId: "sheet",
      added: 2,
      skippedWithoutReason: 1,
      summary: { new: 2 },
    });
    expect((await call("GET", `${report}?jobId=other`)).data.report).toBeNull();
    expect((await call("GET", `${report}?jobId=copy`)).data.report).toBeNull();
  });

  it("refuses a sender commit using the preview for another mapping", async () => {
    const { call, raw } = setup();
    const answers = `/api/events/${EV}/answer-imports`;
    await call("POST", path, { rows: [row("Invented Fixture")] });
    const rows = [{ Name: "Invented Fixture", Response: "Confirmed", Other: "Declined" }];
    const first = { rows, mapping: { Name: "name", Response: "answer", Other: "ignore" } };
    const reviewed = await call("POST", `${answers}/preview`, first);
    expect(reviewed.data.rows[0].to).toBe("confirmed");
    const remapped = { rows, mapping: { Name: "name", Response: "ignore", Other: "answer" } };
    const refused = await call("POST", answers, { ...remapped, previewToken: reviewed.data.previewToken });
    expect(refused).toMatchObject({ status: 409, data: { error: "preview_changed" } });
    expect(count(raw, "SELECT count(*) AS n FROM answer_import")).toBe(0);
    const next = await call("POST", `${answers}/preview`, remapped);
    expect(next.data.rows[0].to).toBe("declined");
    expect((await call("POST", answers, { ...remapped, previewToken: next.data.previewToken })).data.changed).toBe(1);
    const stale = await call("POST", answers, { ...first, previewToken: reviewed.data.previewToken });
    expect(stale).toMatchObject({ status: 409, data: { error: "preview_changed" } });
  });

  it("recovers a dropped sender reply by job ID and never reapplies that job", async () => {
    const { call, raw, hooks } = setup();
    const answers = `/api/events/${EV}/answer-imports`;
    await call("POST", path, { rows: [row("Invented Fixture")] });
    const sheet = { rows: [{ Name: "Invented Fixture", Response: "Confirmed" }], mapping: { Name: "name", Response: "answer" } };
    const preview = await call("POST", `${answers}/preview`, sheet);
    const jobId = crypto.randomUUID();
    const body = { ...sheet, previewToken: preview.data.previewToken, jobId };
    const report = { importId: jobId, changed: 1, flagged: 0, staleSkipped: 0, untickedConflicts: 0, undoneAt: null };
    const lookup = `${answers}?jobId=${jobId}`;

    hooks.beforeBatch = async function aSecondDeliveryCommitsFirstAndItsReplyIsLost() {
      await call("POST", answers, body);
    };
    expect(await call("POST", answers, body)).toMatchObject({ status: 200, data: report });
    expect(await call("GET", lookup)).toMatchObject({ status: 200, data: { report } });
    expect((await call("GET", `${answers}?jobId=${crypto.randomUUID()}`)).data.report).toBeNull();
    expect(await call("POST", answers, { ...body, ticked: [1] })).toMatchObject({ status: 409, data: { error: "import_payload_changed" } });
    expect((await call("POST", `${answers}/${jobId}/undo`, {})).data.restored).toBe(1);
    expect((await call("POST", answers, body)).data).toMatchObject({ ...report, undoneAt: expect.any(Number) });
    expect(count(raw, "SELECT count(*) AS n FROM answer_import")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'answers_import'")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'not_called'")).toBe(1);
    raw.prepare("UPDATE event SET deleted_at = ? WHERE id = ?").run(Date.now(), EV);
    expect((await call("GET", lookup)).status).toBe(404);
    expect((await call("POST", answers, body)).status).toBe(404);
  });
});

describe("atomic sender answers undo", () => {
  const answers = `/api/events/${EV}/answer-imports`;

  async function savedAnswers() {
    const fixture = setup();
    await fixture.call("POST", `/api/events/${EV}/import`, { rows: [row("Status Fixture"), row("Call Fixture")] });
    const sheet = {
      rows: [
        { Name: "Status Fixture", Response: "Confirmed" },
        { Name: "Call Fixture", Response: "Unclear" },
      ],
      mapping: { Name: "name", Response: "answer" },
    };
    const preview = await fixture.call("POST", `${answers}/preview`, sheet);
    const jobId = crypto.randomUUID();
    const saved = await fixture.call("POST", answers, { ...sheet, previewToken: preview.data.previewToken, jobId });
    expect(saved).toMatchObject({ status: 201, data: { changed: 1, flagged: 1 } });
    return { ...fixture, report: `${answers}?jobId=${jobId}`, undo: `${answers}/${jobId}/undo` };
  }

  it("rolls back the claim and the reversals if a statement fails during Undo", async () => {
    const { call, raw, hooks, report, undo } = await savedAnswers();
    hooks.beforeBatch = () =>
      raw.exec(`CREATE TRIGGER fail_undo_flag BEFORE UPDATE OF needs_call_at ON guest
      WHEN OLD.needs_call_at IS NOT NULL AND NEW.needs_call_at IS NULL BEGIN SELECT RAISE(ABORT, 'forced Undo failure'); END`);

    expect((await call("POST", undo, {})).status).toBe(500);
    expect((await call("GET", report)).data.report.undoneAt).toBeNull();
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'confirmed'")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE needs_call_at IS NOT NULL")).toBe(1);
    expect(
      count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'answers_import_undo' OR (via IS NULL AND field = 'status')"),
    ).toBe(0);

    raw.exec("DROP TRIGGER fail_undo_flag");
    expect(await call("POST", undo, {})).toMatchObject({ status: 200, data: { restored: 1, unflagged: 1, kept: 0 } });
    expect((await call("GET", report)).data.report.undoneAt).toEqual(expect.any(Number));
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'not_called' AND needs_call_at IS NULL")).toBe(2);
  });

  it("refuses Undo when the event closes at the write, even if it reopens before the reply", async () => {
    const { call, raw, hooks, report, undo } = await savedAnswers();
    const status = raw.prepare("UPDATE event SET status = ? WHERE id = ?");
    hooks.beforeBatch = () => {
      status.run("closed", EV);
    };
    hooks.afterBatch = () => {
      status.run("active", EV);
    };

    expect(await call("POST", undo, {})).toMatchObject({ status: 409, data: { error: "event_closed" } });
    expect((await call("GET", report)).data.report.undoneAt).toBeNull();
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'confirmed'")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE needs_call_at IS NOT NULL")).toBe(1);
    expect(
      count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'answers_import_undo' OR (via IS NULL AND field = 'status')"),
    ).toBe(0);

    expect(await call("POST", undo, {})).toMatchObject({ status: 200, data: { restored: 1, unflagged: 1, kept: 0 } });
  });
});

describe("guest adds during an ordinary import", () => {
  const importsPath = `/api/events/${EV}/import`;
  const guestsPath = `/api/events/${EV}/guests`;
  const a = { name: "ضيف ألف (تجريبي)", phone: "0520000001" };
  const byName = { name: "ضَيف الف (تجريبي)", phone: "0520000002" };
  const byPhone = { name: "ضيف باء (تجريبي)", phone: "+966 52 000 0001" };
  const distinct = { name: "ضيف جيم (تجريبي)", phone: "0520000003" };

  it("seeks by event and name key when the import batch checks its planned rows", async () => {
    const ran: Ran[] = [];
    const { raw, call } = setup(ran);
    expect((await call("POST", importsPath, { rows: [a, distinct] })).status).toBe(201);
    const insert = ran.find((stmt) => stmt.sql.startsWith('insert into "import_job"'));
    if (!insert) throw new Error("Expected an import job insert");
    const plan = raw.prepare(`EXPLAIN QUERY PLAN ${insert.sql}`).all(...insert.params);
    const seeks = plan.filter(
      (row) => typeof row.detail === "string" && /guest_event_key_idx \(event_id=\? AND name_key=\?\)/.test(row.detail),
    );
    expect(seeks).toHaveLength(1);
  });

  it.each([a, byName])("skips a row that another ordinary import just committed", async (duplicate) => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = async () => {
      const first = await call("POST", importsPath, { rows: [a] });
      expect(first.status).toBe(201);
      expect(first.data.added).toBe(1);
    };
    const second = await call("POST", importsPath, { rows: [duplicate, distinct] });
    expect(second.status).toBe(201);
    expect(second.data.added).toBe(1);
    expect(second.data.skipped).toEqual([{ index: 0, error: "duplicate" }]);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM person")).toBe(2);
  });

  it("skips a name a manual add committed after the import read the list", async () => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = async () => {
      expect((await call("POST", guestsPath, a)).status).toBe(201);
    };
    const imported = await call("POST", importsPath, { rows: [byName, distinct] });
    expect(imported.status).toBe(201);
    expect(imported.data.added).toBe(1);
    expect(imported.data.skipped).toEqual([{ index: 0, error: "duplicate" }]);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM person")).toBe(2);
  });

  it.each([importsPath, guestsPath])("skips a shared phone already in the live list during planning (%s)", async (path) => {
    const { raw, call } = setup();
    const first = path === importsPath ? { rows: [a] } : a;
    expect((await call("POST", path, first)).status).toBe(201);
    const imported = await call("POST", importsPath, { rows: [byPhone, distinct] });
    expect(imported.data).toMatchObject({ added: 1, skipped: [{ index: 0, error: "duplicate" }] });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(2);
  });

  it.each([byName, byPhone])("allows a deliberate manual add when an import commits the matching row first", async (duplicate) => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = async () => {
      expect((await call("POST", importsPath, { rows: [a] })).status).toBe(201);
    };
    const manual = await call("POST", guestsPath, duplicate);
    expect(manual.status).toBe(201);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'add'")).toBe(1);
  });

  it("keeps a distinct manual guest when an import commits first", async () => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = async () => {
      expect((await call("POST", importsPath, { rows: [a] })).status).toBe(201);
    };
    expect((await call("POST", guestsPath, distinct)).status).toBe(201);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(2);
  });
});

describe("copying guests during an ordinary import", () => {
  const sourceId = "ev_source";
  const importsPath = `/api/events/${EV}/import`;
  const copyPath = `/api/events/${EV}/copy`;
  const shared = { name: "ضيف مشترك تجريبي", phone: "0520000001" };
  const copy = { sourceEventId: sourceId, who: "all", commit: true };

  function copySetup() {
    const ctx = setup();
    ctx.raw.exec(
      `INSERT INTO event (id, org_id, name_ar, created_at, updated_at) VALUES ('${sourceId}', '${ORG}', 'حفل سابق تجريبي', 1, 1)`,
    );
    return ctx;
  }

  it("rolls back the entire copy and replans when the import reaches D1 first", async () => {
    const { raw, call, hooks } = copySetup();
    const distinct = fixtureRows(1050);
    expect((await call("POST", `/api/events/${sourceId}/import`, { rows: [...distinct, shared] })).data.added).toBe(1051);
    hooks.beforeBatch = async () => {
      expect((await call("POST", importsPath, { rows: [shared] })).data.added).toBe(1);
    };
    const copied = await call("POST", copyPath, copy);
    expect(copied.status).toBe(201);
    expect(copied.data).toMatchObject({ picked: 1051, added: 1050, duplicates: 1 });
    expect(count(raw, `SELECT count(*) AS n FROM guest WHERE event_id = '${EV}'`)).toBe(1051);
    expect(count(raw, `SELECT count(*) AS n FROM import_job WHERE event_id = '${EV}'`)).toBe(2);
    expect(count(raw, `SELECT count(*) AS n FROM activity WHERE event_id = '${EV}' AND action = 'import'`)).toBe(2);
  });

  it("refuses a copy when the destination closes after planning", async () => {
    const { raw, call, hooks } = copySetup();
    expect((await call("POST", `/api/events/${sourceId}/import`, { rows: [shared] })).data.added).toBe(1);
    hooks.beforeBatch = () => {
      raw.prepare("UPDATE event SET status = 'closed' WHERE id = ?").run(EV);
    };
    expect(await call("POST", copyPath, copy)).toMatchObject({ status: 409, data: { error: "event_closed" } });
    expect(count(raw, `SELECT count(*) AS n FROM guest WHERE event_id = '${EV}'`)).toBe(0);
    expect(count(raw, `SELECT count(*) AS n FROM import_job WHERE event_id = '${EV}'`)).toBe(0);
  });

  it("keeps distinct import rows when the copy reaches D1 first", async () => {
    const { raw, call, hooks } = copySetup();
    expect((await call("POST", `/api/events/${sourceId}/import`, { rows: [shared] })).data.added).toBe(1);
    hooks.beforeBatch = async () => {
      expect((await call("POST", copyPath, copy)).data.added).toBe(1);
    };
    const imported = await call("POST", importsPath, { rows: [shared, { name: "ضيف آخر تجريبي" }] });
    expect(imported.data).toMatchObject({ added: 1, skipped: [{ index: 0, error: "duplicate" }] });
    expect(count(raw, `SELECT count(*) AS n FROM guest WHERE event_id = '${EV}'`)).toBe(2);
  });

  it("plans against the current directory name that the copy will write", async () => {
    const { raw, call } = copySetup();
    expect((await call("POST", `/api/events/${sourceId}/guests`, { name: "ضيف قديم تجريبي" })).status).toBe(201);
    expect((await call("POST", `/api/events/${EV}/guests`, shared)).status).toBe(201);
    raw.prepare(`UPDATE person SET name = ? WHERE id = (SELECT person_id FROM guest WHERE event_id = ?)`).run(shared.name, sourceId);
    const preview = await call("POST", copyPath, { ...copy, commit: false });
    expect(preview.data).toMatchObject({ picked: 1, add: 0, duplicates: 1 });
    const copied = await call("POST", copyPath, copy);
    expect(copied.data).toMatchObject({ jobId: null, added: 0, duplicates: 1 });
  });

  it("skips a repeated name in the source and still copies the other guests", async () => {
    const { call } = copySetup();
    for (const guest of [shared, { ...shared, phone: "0520000002" }, { name: "ضيف آخر تجريبي" }]) {
      expect((await call("POST", `/api/events/${sourceId}/guests`, guest)).status).toBe(201);
    }
    const copied = await call("POST", copyPath, copy);
    expect(copied.data).toMatchObject({ picked: 3, added: 2, duplicates: 1 });
  });
});

describe("a large import lands whole or not at all", () => {
  it("writes nothing when a later chunk fails in an import with a named detail", async () => {
    const { raw, call } = setup();
    raw.exec(
      `CREATE TRIGGER fail_late BEFORE INSERT ON guest WHEN NEW.name = 'سطر الفشل (تجريبي)' BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    );
    const rows = Array.from({ length: 1050 }, (_, i) =>
      row(i === 1024 ? "سطر الفشل (تجريبي)" : `ضيف رقم ${i + 1} (تجريبي)`, { "new:1": `مقعد ${i + 1}` }),
    );
    const r = await call("POST", `/api/events/${EV}/import`, named(rows, "رقم المقعد"));
    expect(r.status).toBe(500);
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM import_job")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM guest_detail")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM event_detail")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM person")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM activity")).toBe(0);
  });

  it("commits all 250 rows when nothing fails", async () => {
    const { raw, call } = setup();
    const rows = Array.from({ length: 250 }, (_, i) => row(`ضيف رقم ${i + 1} (تجريبي)`, { "new:1": `مقعد ${i + 1}` }));
    const r = await call("POST", `/api/events/${EV}/import`, named(rows, "رقم المقعد"));
    expect(r.status).toBe(201);
    expect(r.data.skipped).toEqual([]);
    expect(r.data.added).toBe(250);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(250);
  });
});

describe("changes landing between reading and writing", () => {
  it("two imports naming the same new detail at once both land, in one detail", async () => {
    const { raw, call } = setup();
    const [a, b] = await Promise.all([
      call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم اللوحة")),
      call("POST", `/api/events/${EV}/import`, named([row("نوف الافتراضي (تجريبي)", { "new:1": "ب 2" })], "رقم  اللوحة")),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(count(raw, "SELECT count(*) AS n FROM guest_detail")).toBe(1);
    const id = detailId(raw, "رقم اللوحة")!;
    const values = (raw.prepare(`SELECT json_extract(details, '$."${id}"') AS v FROM guest ORDER BY name`).all() as { v: string }[]).map(
      (x) => x.v,
    );
    expect(values.sort()).toEqual(["أ 1", "ب 2"]);
  });

  it("a detail's kind changed in Settings before the write is checked again: no text lands under a number", async () => {
    const { raw, call, hooks } = setup();
    const first = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)")], "عدد المرافقين"));
    expect(first.status).toBe(201);
    const id = detailId(raw, "عدد المرافقين")!;
    hooks.beforeBatch = async () => {
      hooks.beforeBatch = undefined;
      const patched = await call("PATCH", `/api/library/details/${id}`, { kind: "number" });
      expect(patched.status).toBe(200);
    };
    const r = await call("POST", `/api/events/${EV}/import`, named([row("نوف الافتراضي (تجريبي)", { "new:1": "اثنان" })], "عدد المرافقين"));
    expect(r.status).toBe(201);
    const v = (
      raw
        .prepare(`SELECT json_extract(details, '$."${id}"') AS v FROM guest WHERE name = 'نوف الافتراضي (تجريبي)' AND deleted_at IS NULL`)
        .get() as { v: unknown } | undefined
    )?.v;
    expect(v === undefined || v === null || typeof v === "number").toBe(true);
    expect(r.data.skipped).toEqual([{ index: 0, error: "detail_invalid:detail", detail: { labelAr: "عدد المرافقين", labelEn: null } }]);
  });

  it("an undo switching a detail off just before a reusing import: the import switches it on again", async () => {
    const { raw, call, hooks } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const id = detailId(raw, "رقم المقعد")!;
    hooks.beforeBatch = async () => {
      hooks.beforeBatch = undefined;
      const u = await call("POST", `/api/imports/${a.data.jobId}/undo`, {});
      expect(u.data.detailsOff).toBe(1);
    };
    const b = await call("POST", `/api/events/${EV}/import`, named([row("نوف الافتراضي (تجريبي)", { "new:1": "ب 2" })], "رقم المقعد"));
    expect(b.status).toBe(201);
    expect(enabled(raw, id)).toBe(true);
    const u = await call("POST", `/api/imports/${b.data.jobId}/undo`, {});
    expect(u.data.detailsOff).toBe(1);
    expect(enabled(raw, id)).toBe(false);
  });
});

describe("what an import switched on is the server's record", () => {
  it("a summary that claims a detail was switched on does not let undo switch it off", async () => {
    const { raw, call } = setup();
    const made = await call("POST", "/api/library/details", { labelAr: "الطرف", kind: "text" });
    const victim = made.data.detail.id as string;
    expect((await call("PUT", `/api/events/${EV}/details`, { ids: [victim] })).status).toBe(200);
    const r = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: {},
      rows: [row("سارة التجريبية (تجريبي)")],
      summary: { detailsOn: [victim], named: { on: [victim], used: [victim] } },
    });
    expect(r.status).toBe(201);
    const u = await call("POST", `/api/imports/${r.data.jobId}/undo`, {});
    expect(u.data.detailsOff).toBe(0);
    expect(enabled(raw, victim)).toBe(true);
  });

  it("undoing two imports that share a named detail switches it off once neither holds a value", async () => {
    const { raw, call } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const b = await call("POST", `/api/events/${EV}/import`, named([row("نوف الافتراضي (تجريبي)", { "new:1": "ب 2" })], "رقم المقعد"));
    const id = detailId(raw, "رقم المقعد")!;
    expect((await call("POST", `/api/imports/${a.data.jobId}/undo`, {})).data.detailsOff).toBe(0);
    expect(enabled(raw, id)).toBe(true);
    expect((await call("POST", `/api/imports/${b.data.jobId}/undo`, {})).data.detailsOff).toBe(1);
    expect(enabled(raw, id)).toBe(false);
  });

  it("a detail a person switched on in Settings after the import stays on through the undo", async () => {
    const { raw, call } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const id = detailId(raw, "رقم المقعد")!;
    await new Promise((r) => setTimeout(r, 5));
    expect((await call("PUT", `/api/events/${EV}/details`, { ids: [id] })).status).toBe(200);
    expect((await call("POST", `/api/imports/${a.data.jobId}/undo`, {})).data.detailsOff).toBe(0);
    expect(enabled(raw, id)).toBe(true);
  });
});

describe("an import that adds nobody", () => {
  it("creates and switches on no named detail", async () => {
    const { raw, call } = setup();
    await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: {},
      rows: [row("سارة التجريبية (تجريبي)")],
      summary: {},
    });
    const r = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ added: 0, detailsOn: 0 });
    expect(detailId(raw, "رقم المقعد")).toBeUndefined();
    expect(count(raw, "SELECT count(*) AS n FROM event_detail")).toBe(0);
  });
});

describe("a named detail's name is checked on the server too", () => {
  it("refuses a number, a direction mark alone, a fixed field's name and a long name, writing nothing", async () => {
    const { raw, call } = setup();
    for (const [label, reason] of [
      [7, "label_not_text"],
      ["‏", "label_empty"],
      ["الجوال", "label_fixed_field"],
      ["ب".repeat(81), "label_too_long"],
    ] as const) {
      const r = await call("POST", `/api/events/${EV}/import`, {
        ...named([row("سارة التجريبية (تجريبي)")], "x"),
        namedDetails: [{ ref: "new:1", label }],
      });
      expect([r.status, r.data.error, r.data.reason]).toEqual([400, "named_details_invalid", reason]);
    }
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
  });
});

describe("undo finds a detail an import used through an ordinary column", () => {
  it("the last undo switches off a detail another import created, once no live guest holds a value", async () => {
    const { raw, call } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const id = detailId(raw, "رقم المقعد")!;
    const b = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: { الاسم: "name", المقعد: `detail:${id}` },
      rows: [row("نوف الافتراضي (تجريبي)", { [id]: "ب 2" })],
      summary: {},
    });
    expect(b.status).toBe(201);
    expect((await call("POST", `/api/imports/${a.data.jobId}/undo`, {})).data).toMatchObject({ removed: 1, detailsOff: 0 });
    expect(enabled(raw, id)).toBe(true);
    expect((await call("POST", `/api/imports/${b.data.jobId}/undo`, {})).data).toMatchObject({ removed: 1, detailsOff: 1 });
    expect(enabled(raw, id)).toBe(false);
  });
});

describe("a picked library detail is kept by its id", () => {
  it("stores the value under the detail picked by its English label, not the first of the same Arabic label", async () => {
    const { raw, call } = setup();
    const first = (await call("POST", "/api/library/details", { labelAr: "المقعد", labelEn: "Seat A", kind: "text" })).data.detail
      .id as string;
    const second = (await call("POST", "/api/library/details", { labelAr: "المقعد", labelEn: "Seat B", kind: "text" })).data.detail
      .id as string;
    const r = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: { الاسم: "name", "Seat B": `detail:${second}` },
      rows: [row("سارة التجريبية (تجريبي)", { [second]: "ب 7" })],
      summary: {},
      namedDetails: [{ id: second }],
    });
    expect(r.status).toBe(201);
    const stored = JSON.parse((raw.prepare("SELECT details FROM guest").get() as { details: string }).details);
    expect(stored).toEqual({ [second]: "ب 7" });
    expect(enabled(raw, second)).toBe(true);
    expect(enabled(raw, first)).toBe(false);
  });

  it("refuses an id outside this organisation's live library, writing nothing", async () => {
    const { raw, call } = setup();
    raw.exec(`INSERT INTO organization (id, name, slug, created_at) VALUES ('org_other', 'جهة أخرى', 'other-org', 1)`);
    raw.exec(
      `INSERT INTO guest_detail (id, org_id, key, label_ar, kind, choices, required, show_list, show_filter, show_import, show_report, sort, created_at, updated_at) VALUES ('d_other', 'org_other', 'seat', 'المقعد', 'text', '[]', 0, 1, 0, 1, 0, 0, 1, 1)`,
    );
    const archived = (await call("POST", "/api/library/details", { labelAr: "قديم", kind: "text" })).data.detail.id as string;
    await call("PATCH", `/api/library/details/${archived}`, { archived: true });
    for (const id of ["d_other", archived]) {
      const r = await call("POST", `/api/events/${EV}/import`, {
        fileName: "x.xlsx",
        mapping: {},
        rows: [row("سارة التجريبية (تجريبي)", { [id]: "x" })],
        summary: {},
        namedDetails: [{ id }],
      });
      expect([r.status, r.data.error, r.data.reason]).toEqual([400, "named_details_invalid", "detail_unknown"]);
    }
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM event_detail")).toBe(0);
  });

  it("a Settings reorder between the plan and the write changes the plan: a new name lands in the detail first after it", async () => {
    const { raw, call, hooks } = setup();
    const a = (await call("POST", "/api/library/details", { labelAr: "الطاولة", labelEn: "Table A", kind: "text" })).data.detail
      .id as string;
    const b = (await call("POST", "/api/library/details", { labelAr: "الطاولة", labelEn: "Table B", kind: "text" })).data.detail
      .id as string;
    hooks.beforeBatch = async () => {
      hooks.beforeBatch = undefined;
      expect((await call("PUT", "/api/library/details/order", { ids: [b, a] })).status).toBe(200);
    };
    const r = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "ط 3" })], "الطاولة"));
    expect(r.status).toBe(201);
    const stored = JSON.parse((raw.prepare("SELECT details FROM guest").get() as { details: string }).details);
    expect(stored).toEqual({ [b]: "ط 3" });
    expect([enabled(raw, a), enabled(raw, b)]).toEqual([false, true]);
  });
});

describe("an event closed between the check and the write takes nothing", () => {
  it("answers 409 event_closed and writes no guest, job, history, detail or switch", async () => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = () => {
      hooks.beforeBatch = undefined;
      raw.exec(`UPDATE event SET status = 'closed' WHERE id = '${EV}'`);
    };
    const r = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    expect([r.status, r.data.error]).toEqual([409, "event_closed"]);
    for (const table of ["guest", "import_job", "activity", "guest_detail", "event_detail", "person"]) {
      expect(count(raw, `SELECT count(*) AS n FROM ${table}`), table).toBe(0);
    }
  });

  it("an undo racing the close keeps every guest and switch", async () => {
    const { raw, call, hooks } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const id = detailId(raw, "رقم المقعد")!;
    hooks.beforeBatch = () => {
      hooks.beforeBatch = undefined;
      raw.exec(`UPDATE event SET status = 'archived' WHERE id = '${EV}'`);
    };
    const u = await call("POST", `/api/imports/${a.data.jobId}/undo`, {});
    expect([u.status, u.data.error]).toEqual([409, "event_closed"]);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE deleted_at IS NULL")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM import_job WHERE undone_at IS NULL")).toBe(1);
    expect(enabled(raw, id)).toBe(true);
  });
});

describe("two columns never land in one detail", () => {
  const twoNames = (rows: unknown[]) => ({
    fileName: "x.xlsx",
    mapping: { الاسم: "name", الطاولة: "detail:new:1", Table: "detail:new:2" },
    rows,
    summary: {},
    namedDetails: [
      { ref: "new:1", label: "رقم الطاولة" },
      { ref: "new:2", label: "Table no" },
    ],
  });
  const nothingWritten = (raw: RawDb) => {
    for (const table of ["guest", "import_job", "activity", "event_detail", "person"])
      expect(count(raw, `SELECT count(*) AS n FROM ${table}`), table).toBe(0);
  };

  it("refuses two new names that one library detail answers to, writing nothing", async () => {
    const { raw, call } = setup();
    const id = (await call("POST", "/api/library/details", { labelAr: "رقم الطاولة", labelEn: "Table no", kind: "text" })).data.detail
      .id as string;
    const r = await call(
      "POST",
      `/api/events/${EV}/import`,
      twoNames([row("سارة التجريبية (تجريبي)", { "new:1": "ط 1", "new:2": "T 2" })]),
    );
    expect([r.status, r.data.error, r.data.refs, r.data.detail]).toEqual([
      409,
      "details_collide",
      ["new:1", "new:2"],
      { labelAr: "رقم الطاولة", labelEn: "Table no" },
    ]);
    expect(id).toBeTruthy();
    nothingWritten(raw);
    expect(count(raw, "SELECT count(*) AS n FROM guest_detail")).toBe(1);
  });

  it("refuses them on a replan too, when a teammate adds that detail between the plan and the write", async () => {
    const { raw, call, hooks } = setup();
    hooks.beforeBatch = async () => {
      hooks.beforeBatch = undefined;
      expect((await call("POST", "/api/library/details", { labelAr: "رقم الطاولة", labelEn: "Table no", kind: "text" })).status).toBe(201);
    };
    const r = await call(
      "POST",
      `/api/events/${EV}/import`,
      twoNames([row("سارة التجريبية (تجريبي)", { "new:1": "ط 1", "new:2": "T 2" })]),
    );
    expect([r.status, r.data.error, r.data.refs]).toEqual([409, "details_collide", ["new:1", "new:2"]]);
    nothingWritten(raw);
    expect(count(raw, "SELECT count(*) AS n FROM guest_detail")).toBe(1);
  });

  it("refuses a new name that lands in a detail another column already maps to", async () => {
    const { raw, call } = setup();
    const id = (await call("POST", "/api/library/details", { labelAr: "المقعد", kind: "text" })).data.detail.id as string;
    expect((await call("PUT", `/api/events/${EV}/details`, { ids: [id] })).status).toBe(200);
    const r = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: { الاسم: "name", مقعد: `detail:${id}`, "مقعد ثان": "detail:new:1" },
      rows: [row("سارة التجريبية (تجريبي)", { [id]: "أ 1", "new:1": "ب 2" })],
      summary: {},
      namedDetails: [{ ref: "new:1", label: "المقعد" }],
    });
    expect([r.status, r.data.error, r.data.refs]).toEqual([409, "details_collide", [id, "new:1"].sort()]);
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
  });

  it("one column whose rows name its detail by the new name or by the id lands every value", async () => {
    const { raw, call } = setup();
    const id = (await call("POST", "/api/library/details", { labelAr: "المقعد", kind: "text" })).data.detail.id as string;
    const r = await call(
      "POST",
      `/api/events/${EV}/import`,
      named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" }), row("خالد الحكائي (تجريبي)", { [id]: "ب 2" })], "المقعد"),
    );
    expect([r.status, r.data.added]).toEqual([201, 2]);
    const values = (raw.prepare("SELECT details FROM guest ORDER BY name").all() as { details: string }[]).map((g) =>
      JSON.parse(g.details),
    );
    expect(values).toEqual([{ [id]: "ب 2" }, { [id]: "أ 1" }]);
  });

  it("refuses one row that holds the new name and the id it lands in, writing nothing", async () => {
    const { raw, call } = setup();
    const id = (await call("POST", "/api/library/details", { labelAr: "المقعد", kind: "text" })).data.detail.id as string;
    const r = await call(
      "POST",
      `/api/events/${EV}/import`,
      named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1", [id]: "ب 2" })], "المقعد"),
    );
    expect([r.status, r.data.error, r.data.refs]).toEqual([409, "details_collide", [id, "new:1"].sort()]);
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
  });

  it("refuses two columns mapped to one detail with no new name, writing nothing", async () => {
    const { raw, call } = setup();
    const id = (await call("POST", "/api/library/details", { labelAr: "المقعد", kind: "text" })).data.detail.id as string;
    expect((await call("PUT", `/api/events/${EV}/details`, { ids: [id] })).status).toBe(200);
    const r = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: { الاسم: "name", مقعد: `detail:${id}`, "مقعد ثان": `detail:${id}` },
      rows: [row("سارة التجريبية (تجريبي)", { [id]: "أ 1" })],
      summary: {},
    });
    expect([r.status, r.data.error, r.data.refs, r.data.detail?.labelAr]).toEqual([409, "details_collide", [id], "المقعد"]);
    expect(count(raw, "SELECT count(*) AS n FROM guest")).toBe(0);
  });
});

describe("a refused undo writes nothing", () => {
  it("a second undo sharing the first one's time writes no history line after the event closes", async () => {
    const { raw, call, hooks } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, named([row("سارة التجريبية (تجريبي)", { "new:1": "أ 1" })], "رقم المقعد"));
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    try {
      hooks.beforeBatch = async () => {
        hooks.beforeBatch = undefined;
        expect((await call("POST", `/api/imports/${a.data.jobId}/undo`, {})).status).toBe(200);
        raw.exec(`UPDATE event SET status = 'closed' WHERE id = '${EV}'`);
      };
      const second = await call("POST", `/api/imports/${a.data.jobId}/undo`, {});
      expect([second.status, second.data.error]).toEqual([409, "event_closed"]);
    } finally {
      now.mockRestore();
    }
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'import_undo'")).toBe(1);
  });
});

describe("an undo's refusal comes from the batch that tried the claim", () => {
  it("an event closed at the claim and opened again before the answer says event_closed, and the job can still be undone", async () => {
    const { raw, call, hooks } = setup();
    const a = await call("POST", `/api/events/${EV}/import`, {
      fileName: "x.xlsx",
      mapping: {},
      rows: [row("سارة التجريبية (تجريبي)")],
      summary: {},
    });
    hooks.beforeBatch = () => {
      hooks.beforeBatch = undefined;
      raw.exec(`UPDATE event SET status = 'closed' WHERE id = '${EV}'`);
    };
    hooks.afterBatch = () => {
      hooks.afterBatch = undefined;
      raw.exec(`UPDATE event SET status = 'active' WHERE id = '${EV}'`);
    };
    const u = await call("POST", `/api/imports/${a.data.jobId}/undo`, {});
    expect([u.status, u.data.error]).toEqual([409, "event_closed"]);
    expect(count(raw, "SELECT count(*) AS n FROM import_job WHERE undone_at IS NULL")).toBe(1);
    const again = await call("POST", `/api/imports/${a.data.jobId}/undo`, {});
    expect([again.status, again.data.removed]).toEqual([200, 1]);
  });
});
