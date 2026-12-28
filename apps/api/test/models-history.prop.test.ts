import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RUNS } from "../../../packages/domain/test/properties/gen.ts";
import { Batch, Init, OneLinePerLandedChange, Read, lines, type HistoryModel, type Kind } from "./historyModel.ts";
import { adminOfOneEvent } from "./modelsApp.ts";

type Step = { kind: Kind; seenOlder: boolean; fields: 1 | 2; during: Step[] };

const { step: stepArb } = fc.letrec<{ step: Step }>((tie) => ({
  step: fc.record({
    kind: fc.constantFrom<Kind>("patch", "patch", "delete", "restore"),
    seenOlder: fc.oneof({ weight: 1, arbitrary: fc.constant(true) }, { weight: 4, arbitrary: fc.constant(false) }),
    fields: fc.constantFrom<1 | 2>(1, 2),
    during: fc.oneof({ depthSize: "small", maxDepth: 3 }, fc.constant<Step[]>([]), fc.array(tie("step"), { maxLength: 2 })),
  }),
}));

const ACTORS = Array.from({ length: 8 }, (_, depth) => `a${depth}`);
const lineCountIn = (raw: ReturnType<typeof adminOfOneEvent>["raw"]) =>
  Number((raw.prepare("SELECT count(*) AS n FROM activity WHERE guest_id = 'g1'").get() as { n: number }).n);

describe("the History model (models/History.tla) and the guest routes agree", () => {
  it("on generated requests with stale versions and teammates' writes landing between a route's read and its batch, the database's versions and history lines are the model's", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (steps) => {
        const world = adminOfOneEvent();
        world.guest("g1", 1);
        let m: HistoryModel = Init(ACTORS);
        let notes = 0;

        const send = async (st: Step, version: number) => {
          if (st.kind === "patch") {
            notes++;
            const changes: Record<string, unknown> = { notes: `ملاحظة ${notes}` };
            if (st.fields === 2) changes.seats = (world.guestRow("g1").seats % 4) + 1;
            return world.call("PATCH", "/guests/g1", { version, changes });
          }
          return world.call(st.kind === "delete" ? "DELETE" : "POST", st.kind === "delete" ? "/guests/g1" : "/guests/g1/restore", {
            version,
          });
        };

        const run = async (st: Step, depth: number): Promise<void> => {
          const a = ACTORS[depth]!;
          const before = m;
          const linesBefore = lineCountIn(world.raw);
          const current = world.guestRow("g1").version;
          if (st.seenOlder && current > 1) {
            const answer = await send(st, current - 1);
            expect([404, 409]).toContain(answer.status);
            expect(world.guestRow("g1").version).toBe(current);
            expect(lineCountIn(world.raw)).toBe(linesBefore);
            for (const inner of st.during) await run(inner, depth + 1);
            return;
          }
          const read = Read(m, a, st.kind);
          let duringRan = false;
          let linesAtBatch = linesBefore;
          world.hooks.beforeBatch = async () => {
            duringRan = true;
            if (read) m = read;
            for (const inner of st.during) await run(inner, depth + 1);
            linesAtBatch = lineCountIn(world.raw);
          };
          const answer = await send(st, current);
          world.hooks.beforeBatch = null;
          if (!read) {
            expect(duringRan, `${st.kind} reached its batch though the model's route refuses it`).toBe(false);
            expect(answer.status).toBe(404);
            for (const inner of st.during) await run(inner, depth + 1);
            expect(world.guestRow("g1").version).toBe(m.version);
            return;
          }
          if (!duringRan) m = read;
          const fieldsWritten = st.kind === "patch" ? st.fields : 1;
          const done = Batch(m, a, fieldsWritten)!;
          m = done.model;
          expect(answer.status, `${st.kind}: ${JSON.stringify(answer.body).slice(0, 120)}`).toBe(done.landed ? 200 : 409);
          expect(lineCountIn(world.raw) - linesAtBatch).toBe(done.landed ? fieldsWritten : 0);
          const row = world.guestRow("g1");
          expect(row.version).toBe(m.version);
          expect(row.deletedAt !== null).toBe(m.deleted);
          expect(lineCountIn(world.raw)).toBe(lines(m));
          expect(OneLinePerLandedChange(m)).toBe(true);
          expect(m.version).toBeGreaterThanOrEqual(before.version);
          expect(lineCountIn(world.raw)).toBeGreaterThanOrEqual(linesBefore);
        };

        for (const st of steps) await run(st, 0);
        expect(world.guestRow("g1").version).toBe(m.version);
        expect(lineCountIn(world.raw)).toBe(lines(m));
      }),
      { ...RUNS, numRuns: 60 },
    );
  });
});
