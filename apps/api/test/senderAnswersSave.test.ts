import { describe, expect, it, vi } from "vitest";
import { addGuests, answers, answersSetup, count, EV, phone } from "./answersFixture.ts";
import type { Ran, RawDb } from "./standInD1.ts";

const mapping = { Phone: "phone", Response: "answer" };
const sheetOf = (n: number, unclearEvery = 0) =>
  Array.from({ length: n }, (_, i) => ({
    Phone: phone(i + 1),
    Response: unclearEvery && (i + 1) % unclearEvery === 0 ? "ربما" : "Confirmed",
  }));

function event(n: number, ran?: Ran[]) {
  const fixture = answersSetup(ran);
  addGuests(fixture.raw, n);
  const batches: number[] = [];
  const d1 = fixture.binding as unknown as { batch: (stmts: unknown[]) => Promise<unknown> };
  const batch = d1.batch.bind(d1);
  d1.batch = (stmts) => {
    batches.push(stmts.length);
    return batch(stmts);
  };
  return { ...fixture, batches };
}

async function previewed(call: ReturnType<typeof answersSetup>["call"], rows: unknown[]) {
  const preview = await call("POST", `${answers}/preview`, { rows, mapping });
  expect(preview.status).toBe(200);
  return {
    fileName: "ردود.xlsx",
    rows,
    mapping,
    ticked: [],
    previewToken: preview.data.previewToken as string,
    jobId: crypto.randomUUID(),
  };
}

const statuses = (raw: RawDb) =>
  Object.fromEntries(
    (
      raw.prepare("SELECT status, count(*) AS n FROM guest WHERE event_id = ? GROUP BY status").all(EV) as { status: string; n: number }[]
    ).map((r) => [r.status, r.n]),
  );

describe("a 3,000-row answers save is a few set-based statements", () => {
  it("writes 3,000 rows in one batch of at most 30 statements, at most 1,000 rows each", async () => {
    const ran: Ran[] = [];
    const { raw, call, batches } = event(3000, ran);
    const body = await previewed(call, sheetOf(3000, 6));
    batches.length = 0;
    ran.length = 0;
    const saved = await call("POST", answers, body);
    expect(saved).toMatchObject({ status: 201, data: { changed: 2500, flagged: 500, staleSkipped: 0, untickedConflicts: 0 } });
    expect(batches, "the save's only batch").toHaveLength(1);
    expect(batches[0]).toBeLessThanOrEqual(30);
    const rowsPerStatement = ran
      .flatMap((r) => r.params)
      .filter((p): p is string => typeof p === "string" && p.startsWith("[{"))
      .map((p) => (JSON.parse(p) as unknown[]).length);
    expect(Math.max(...rowsPerStatement)).toBeLessThanOrEqual(1000);
    expect(statuses(raw)).toEqual({ confirmed: 2500, not_called: 500 });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE event_id = ? AND needs_call_at IS NOT NULL", EV)).toBe(500);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'confirmed' AND (version != 2 OR answer_via != 'sender')")).toBe(0);
    expect(
      count(
        raw,
        "SELECT count(*) AS n FROM activity WHERE action = 'update' AND field = 'status' AND via = 'sender' AND old_value = 'not_called' AND new_value = 'confirmed'",
      ),
    ).toBe(2500);
    expect(
      count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'needs_call' AND field = 'unclear_answer' AND via = 'sender'"),
    ).toBe(500);
    expect(
      count(
        raw,
        "SELECT count(*) AS n FROM answer_import_change WHERE kind = 'status' AND version_after = 2 AND old_status = 'not_called' AND new_status = 'confirmed'",
      ),
    ).toBe(2500);
  });

  it("leads each set-based statement with the sheet's rows, each finding its guest by id", async () => {
    const ran: Ran[] = [];
    const { raw, call } = event(1400, ran);
    const body = await previewed(call, sheetOf(1400, 7));
    ran.length = 0;
    expect((await call("POST", answers, body)).status).toBe(201);
    const planOf = (st: Ran) =>
      (raw.prepare(`EXPLAIN QUERY PLAN ${st.sql}`).all(...st.params) as { detail: string }[]).map((r) => r.detail);
    const provesTheHandoff = (r: Ran) => /^update "message"/i.test(r.sql);
    const setBased = ran.filter((r) => /json_each/.test(r.sql) && !provesTheHandoff(r));
    expect(setBased, "status changes in two parts (1,000 and 200) and flags in one: three statements each").toHaveLength(9);
    for (const st of setBased) {
      const plan = planOf(st);
      expect(plan[0], st.sql).toMatch(/^SCAN j VIRTUAL TABLE/);
      expect(plan.join("\n"), st.sql).toMatch(/SEARCH guest USING INDEX sqlite_autoindex_guest_1 \(id=\?\)/);
      expect(plan.join("\n"), st.sql).not.toMatch(/SCAN guest/);
    }
    const handoffProofs = ran.filter(provesTheHandoff);
    expect(handoffProofs, "one statement, led by the guests this save changed or flagged").toHaveLength(1);
    const proofPlan = planOf(handoffProofs[0]!).join("\n");
    expect(proofPlan).toMatch(/SEARCH message USING INDEX message_event_guest_idx \(event_id=\? AND guest_id=\?\)/);
    expect(proofPlan).toMatch(/SEARCH c USING INDEX answer_import_change_import_idx \(import_id=\?\)/);
    expect(proofPlan).toMatch(/SEARCH o USING INDEX message_event_guest_idx \(event_id=\? AND guest_id=\?\)/);
    expect(proofPlan).not.toMatch(/SCAN (message|o|c)\b/);
  });
});

describe("the set-based save keeps its guarantees", () => {
  it("skips a guest a teammate changed between the plan and the write, and counts it as stale", async () => {
    const { raw, call, hooks } = event(1500);
    raw.exec("UPDATE guest SET answer_via = 'link' WHERE id IN ('g3', 'g1101')");
    const body = await previewed(call, sheetOf(1500, 5));
    hooks.beforeBatch = () => {
      raw.exec("UPDATE guest SET status = 'declined', version = version + 1 WHERE id = 'g1201'");
      raw.exec("UPDATE guest SET needs_call_at = 7 WHERE id = 'g1300'");
    };
    const saved = await call("POST", answers, body);
    expect(saved).toMatchObject({ status: 201, data: { changed: 1199, flagged: 299, staleSkipped: 1 } });
    const g = (id: string) =>
      raw.prepare("SELECT status, version, answer_via AS via, needs_call_at AS flag FROM guest WHERE id = ?").get(id);
    expect(g("g1201")).toEqual({ status: "declined", version: 2, via: null, flag: null });
    expect(g("g1300")).toEqual({ status: "not_called", version: 1, via: null, flag: 7 });
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE guest_id IN ('g1201', 'g1300') AND via = 'sender'")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM answer_import_change WHERE guest_id IN ('g1201', 'g1300')")).toBe(0);
    const keptForUndo = count(
      raw,
      "SELECT count(*) AS n FROM answer_import_change WHERE old_answer_via = 'link' AND guest_id IN ('g3', 'g1101')",
    );
    expect(keptForUndo, "the answer source a status replaced is kept for Undo").toBe(2);
  });

  it("lands nothing when the event closes at the write", async () => {
    const { raw, call, hooks } = event(1500);
    const body = await previewed(call, sheetOf(1500, 5));
    hooks.beforeBatch = () => {
      raw.prepare("UPDATE event SET status = 'closed' WHERE id = ?").run(EV);
    };
    expect(await call("POST", answers, body)).toMatchObject({ status: 409, data: { error: "event_closed" } });
    expect(count(raw, "SELECT count(*) AS n FROM answer_import")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM answer_import_change")).toBe(0);
    expect(count(raw, "SELECT count(*) AS n FROM activity")).toBe(0);
    expect(statuses(raw)).toEqual({ not_called: 1500 });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE version != 1 OR needs_call_at IS NOT NULL")).toBe(0);
  });

  it("answers a replay after the commit with the same report, and never applies the job twice", async () => {
    const { raw, call, hooks } = event(1500);
    const body = await previewed(call, sheetOf(1500, 5));
    let early: Awaited<ReturnType<typeof call>> | undefined;
    hooks.afterBatch = async function aRetryOfALostReplyArrivesBeforeTheReadBack() {
      early = await call("POST", answers, body);
    };
    const saved = await call("POST", answers, body);
    expect(saved).toMatchObject({
      status: 201,
      data: { importId: body.jobId, changed: 1200, flagged: 300, staleSkipped: 0, undoneAt: null },
    });
    expect(early).toEqual({ status: 200, data: saved.data });
    expect(await call("POST", answers, body)).toEqual({ status: 200, data: saved.data });
    expect((await call("GET", `${answers}?jobId=${body.jobId}`)).data.report).toEqual(saved.data);
    expect(count(raw, "SELECT count(*) AS n FROM answer_import")).toBe(1);
    expect(count(raw, "SELECT count(*) AS n FROM answer_import_change")).toBe(1500);
    expect(count(raw, "SELECT count(*) AS n FROM activity WHERE action = 'answers_import'")).toBe(1);
  });

  it("answers with the report its own batch wrote, with no read of the import after the batch", async () => {
    const ran: Ran[] = [];
    const { call, hooks } = event(600, ran);
    const body = await previewed(call, sheetOf(600, 4));
    let ranBeforeTheBatch = -1;
    hooks.beforeBatch = () => {
      ranBeforeTheBatch = ran.length;
    };
    ran.length = 0;
    const saved = await call("POST", answers, body);
    expect(saved).toMatchObject({ status: 201, data: { importId: body.jobId, changed: 450, flagged: 150, undoneAt: null } });
    const afterTheBatch = ran.slice(ranBeforeTheBatch).filter((r) => /^select/i.test(r.sql.trim()) && /from "answer_import"/.test(r.sql));
    expect(afterTheBatch).toEqual([]);
    expect((await call("GET", `${answers}?jobId=${body.jobId}`)).data.report).toEqual(saved.data);
  });

  it("answers an eleventh save in a minute with 429 before reading a single guest", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const ran: Ran[] = [];
    const { raw, call } = event(600, ran);
    const body = await previewed(call, sheetOf(600, 4));
    expect((await call("POST", answers, { ...body, jobId: crypto.randomUUID(), previewToken: "x" })).status).toBe(409);
    raw.exec("UPDATE hit_counter SET count = 10");
    ran.length = 0;
    const refused = await call("POST", answers, body);
    expect(refused).toMatchObject({ status: 429, data: { error: "rate_limited" } });
    expect(ran.filter((r) => /^select/i.test(r.sql.trim()) && /from "guest"/.test(r.sql))).toEqual([]);
    expect(count(raw, "SELECT count(*) AS n FROM answer_import")).toBe(0);
    vi.restoreAllMocks();
  });

  it("Undo after a set-based save restores every row and lifts every flag", async () => {
    const { raw, call } = event(2500);
    raw.exec("UPDATE guest SET answer_via = 'link' WHERE id IN ('g11', 'g2401')");
    const body = await previewed(call, sheetOf(2500, 10));
    expect(await call("POST", answers, body)).toMatchObject({ status: 201, data: { changed: 2250, flagged: 250 } });
    expect(await call("POST", `${answers}/${body.jobId}/undo`, {})).toMatchObject({
      status: 200,
      data: { restored: 2250, unflagged: 250, kept: 0 },
    });
    expect(statuses(raw)).toEqual({ not_called: 2500 });
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE needs_call_at IS NOT NULL")).toBe(0);
    const backWithItsSource = count(raw, "SELECT count(*) AS n FROM guest WHERE answer_via = 'link' AND id IN ('g11', 'g2401')");
    expect(backWithItsSource, "each status went back with the answer source it replaced").toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE answer_via IS NOT NULL")).toBe(2);
    expect(count(raw, "SELECT count(*) AS n FROM guest WHERE status = 'not_called' AND version = 3")).toBe(2250);
    expect((await call("GET", `${answers}?jobId=${body.jobId}`)).data.report.undoneAt).toEqual(expect.any(Number));
  });

  it("a call the sheet asks for is not the one a host just cleared, and Undo still lifts it", async () => {
    const { raw, call } = event(1);
    const body = await previewed(call, sheetOf(1, 1));
    const cleared = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(cleared);
    raw.exec(`UPDATE guest SET updated_at = ${cleared}`);
    expect(await call("POST", answers, body)).toMatchObject({ status: 201, data: { flagged: 1 } });
    expect(count(raw, `SELECT count(*) AS n FROM guest WHERE needs_call_at > ${cleared}`)).toBe(1);
    expect(await call("POST", `${answers}/${body.jobId}/undo`, {})).toMatchObject({ status: 200, data: { unflagged: 1 } });
    expect(count(raw, `SELECT count(*) AS n FROM guest WHERE updated_at > ${cleared}`)).toBe(1);
    vi.restoreAllMocks();
  });
});
