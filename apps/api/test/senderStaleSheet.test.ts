import { afterEach, describe, expect, it, vi } from "vitest";
import { MINUTE, senderWorld, START } from "./senderWorld.ts";

afterEach(() => vi.useRealTimers());

describe("an older returned sheet does not replace a caller's newer decision after a second export", () => {
  it("export, a caller confirms, a second export, the first export's late reply says declined: a conflict, kept without the tick", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 10 * MINUTE);
    expect((await f.callerSets("g1", "confirmed")).status).toBe(200);
    f.at(START + 20 * MINUTE);
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    f.at(START + 30 * MINUTE);

    const lateReply = f.returnedSheet([
      ["g1", "يعتذر"],
      ["g2", "مؤكد"],
    ]);
    const preview = await f.preview(lateReply);
    expect(preview.status).toBe(200);
    expect(preview.data.rows.map((r) => [r.row, r.group, r.reason])).toEqual([
      [1, "conflict", "changed_after_export"],
      [2, "change", null],
    ]);

    const saved = await f.save(lateReply);
    expect(saved).toMatchObject({ status: 201, data: { changed: 1, untickedConflicts: 1 } });
    expect([f.statusOf("g1"), f.statusOf("g2")]).toEqual(["confirmed", "confirmed"]);

    const ticked = await f.save(lateReply, [1]);
    expect(ticked).toMatchObject({ status: 201, data: { changed: 1 } });
    expect(f.statusOf("g1")).toBe("declined");
  });

  it("one export, then the reply: a status set before the export takes the sender's answer, one set after it needs the tick, as before", async () => {
    const f = senderWorld();
    expect((await f.callerSets("g1", "confirmed")).status).toBe(200);
    f.at(START + 10 * MINUTE);
    expect((await f.exportSheet(["g1", "g2", "g3"])).status).toBe(201);
    f.at(START + 20 * MINUTE);
    expect((await f.callerSets("g2", "confirmed")).status).toBe(200);
    f.at(START + 30 * MINUTE);

    const reply = f.returnedSheet([
      ["g1", "يعتذر"],
      ["g2", "يعتذر"],
      ["g3", "مؤكد"],
    ]);
    expect((await f.preview(reply)).data.rows.map((r) => r.group)).toEqual(["change", "conflict", "change"]);
  });

  it("two rounds with no person in between: the second round's different answer needs no tick, as before", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 10 * MINUTE);
    expect((await f.save(f.returnedSheet([["g1", "مؤكد"]]))).status).toBe(201);
    f.at(START + 20 * MINUTE);
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 30 * MINUTE);
    expect((await f.preview(f.returnedSheet([["g1", "يعتذر"]]))).data.rows.map((r) => r.group)).toEqual(["change"]);
  });
});

describe("undoing a returned sheet is not a person's decision about attendance", () => {
  it("import, undo, import again: the same sheet changes the same guests again, with no tick", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    const reply = f.returnedSheet([
      ["g1", "مؤكد"],
      ["g2", "يعتذر"],
    ]);
    f.at(START + 10 * MINUTE);
    const first = await f.save(reply);
    expect(first).toMatchObject({ status: 201, data: { changed: 2 } });
    f.at(START + 20 * MINUTE);
    expect(await f.undo(first.data.importId)).toMatchObject({ status: 200, data: { restored: 2 } });
    expect([f.statusOf("g1"), f.statusOf("g2")]).toEqual(["not_called", "not_called"]);

    f.at(START + 30 * MINUTE);
    expect((await f.preview(reply)).data.rows.map((r) => [r.group, r.reason])).toEqual([
      ["change", null],
      ["change", null],
    ]);
    expect(await f.save(reply)).toMatchObject({ status: 201, data: { changed: 2, untickedConflicts: 0 } });
    expect([f.statusOf("g1"), f.statusOf("g2")]).toEqual(["confirmed", "declined"]);
  });

  it("export, the wrong sheet, undo, a second export, the right sheet: the right sheet's answer needs no tick", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 10 * MINUTE);
    const wrong = await f.save(f.returnedSheet([["g1", "يعتذر"]]));
    expect(wrong).toMatchObject({ status: 201, data: { changed: 1 } });
    f.at(START + 20 * MINUTE);
    expect(await f.undo(wrong.data.importId)).toMatchObject({ status: 200, data: { restored: 1 } });
    f.at(START + 30 * MINUTE);
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 40 * MINUTE);
    const right = f.returnedSheet([["g1", "مؤكد"]]);
    expect((await f.preview(right)).data.rows.map((r) => r.group)).toEqual(["change"]);
    expect(await f.save(right)).toMatchObject({ status: 201, data: { changed: 1 } });
    expect(f.statusOf("g1")).toBe("confirmed");
  });

  it("after an undo the status counts as set by whoever set it before the import, at that time: a caller's decision still needs the tick", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1", "g2"])).status).toBe(201);
    const callerDecidedAt = START + 10 * MINUTE;
    f.at(callerDecidedAt);
    f.as("admin", "متصلة تجريبية");
    expect((await f.callerSets("g1", "confirmed")).status).toBe(200);
    f.as("admin", "مديرة التجربة");
    f.at(START + 20 * MINUTE);
    const reply = f.returnedSheet([
      ["g1", "يعتذر"],
      ["g2", "مؤكد"],
    ]);
    const forced = await f.save(reply, [1]);
    expect(forced).toMatchObject({ status: 201, data: { changed: 2 } });
    f.at(START + 30 * MINUTE);
    expect(await f.undo(forced.data.importId)).toMatchObject({ status: 200, data: { restored: 2 } });
    expect(f.statusOf("g1")).toBe("confirmed");

    f.at(START + 40 * MINUTE);
    const again = (await f.preview(reply)).data.rows;
    expect(again.map((r) => [r.group, r.reason, r.changedBy, r.changedAt])).toEqual([
      ["conflict", "changed_after_export", "متصلة تجريبية", callerDecidedAt],
      ["change", null, null, null],
    ]);
  });

  it("an undo that kept a guest a teammate edited since leaves that guest's history as it is", async () => {
    const f = senderWorld();
    expect((await f.exportSheet(["g1"])).status).toBe(201);
    f.at(START + 10 * MINUTE);
    const saved = await f.save(f.returnedSheet([["g1", "مؤكد"]]));
    f.at(START + 20 * MINUTE);
    expect((await f.callerSets("g1", "declined")).status).toBe(200);
    f.at(START + 30 * MINUTE);
    expect(await f.undo(saved.data.importId)).toMatchObject({ status: 200, data: { restored: 0 } });
    expect((await f.preview(f.returnedSheet([["g1", "مؤكد"]]))).data.rows.map((r) => [r.group, r.changedAt])).toEqual([
      ["conflict", START + 20 * MINUTE],
    ]);
  });
});
