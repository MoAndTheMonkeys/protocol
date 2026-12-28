import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  commitPlan,
  DEFAULT_AUTO_CONFIG,
  HANDED_OFF,
  HOUR_MS,
  isConflict,
  nameKey,
  OUTSIDE_CHANNEL,
  planAuto,
  planSenderImport,
  PREPARED,
  readSenderRow,
  riyadhAt,
  standingStatusChange,
  STATUSES,
  UNDO_OF_A_RETURNED_SHEET,
  type AutoGuest,
  type AutoMessage,
  type PlanGuest,
  type Status,
} from "../../src/index.ts";
import { RUNS } from "./gen.ts";

const NAME = "ضيف تجريبي";
const PHONE = "0520990001";
const THE_ONLY_ROW = 1;
const WORD_OF = { confirmed: "مؤكد", declined: "يعتذر" } as const;
const SET_BY_A_RETURNED_SHEET = "sender";

type SheetAnswer = keyof typeof WORD_OF;
type PersonVia = null | "link" | "whatsapp";
type Step =
  | { kind: "export" }
  | { kind: "person"; status: Status; via: PersonVia }
  | { kind: "sheet"; answer: SheetAnswer; ticked: boolean }
  | { kind: "undo" };

type Decision = { at: number; via: string | null } | null;
type World = {
  status: Status;
  decision: Decision;
  exports: number[];
  historyLines: { at: number; via: string | null }[];
  beforeTheLastSheet: { status: Status; decision: Decision } | null;
};

const aStatus = fc.constantFrom<Status>(...STATUSES);
const anAnswer = fc.constantFrom<SheetAnswer>("confirmed", "declined");
const anExport = fc.constant<Step>({ kind: "export" });
const aPersonsDecision = fc.record({
  kind: fc.constant("person" as const),
  status: aStatus,
  via: fc.constantFrom<PersonVia>(null, "link", "whatsapp"),
});
const aReturnedSheet = fc.record({ kind: fc.constant("sheet" as const), answer: anAnswer, ticked: fc.boolean() });
const anUndoOfTheLastSheet = fc.constant<Step>({ kind: "undo" });
const anyStep: fc.Arbitrary<Step> = fc.oneof(anExport, aPersonsDecision, aReturnedSheet, anUndoOfTheLastSheet);

const factsOf = (w: World, standing = standingStatusChange(w.historyLines)): PlanGuest => ({
  id: "g1",
  name: NAME,
  honorific: null,
  nameKey: nameKey(NAME),
  phone: PHONE,
  status: w.status,
  version: 1,
  needsCall: false,
  statusChangedAt: standing?.at ?? null,
  statusChangedVia: standing?.via ?? null,
  exportedAt: w.exports.length ? Math.max(...w.exports) : null,
  firstExportedAt: w.exports.length ? Math.min(...w.exports) : null,
});

function decide(w: World, status: Status, line: { at: number; via: string | null }) {
  w.status = status;
  w.decision = line;
  w.historyLines.push(line);
}

function undoTheLastSheet(w: World, now: number) {
  if (!w.beforeTheLastSheet) return;
  Object.assign(w, w.beforeTheLastSheet);
  w.historyLines.push({ at: now, via: UNDO_OF_A_RETURNED_SHEET });
  w.beforeTheLastSheet = null;
}

function importSheet(w: World, step: { answer: SheetAnswer; ticked: boolean }, now: number) {
  const row = readSenderRow({ p: PHONE, a: WORD_OF[step.answer] }, { p: "phone", a: "answer" }, THE_ONLY_ROW);
  const plan = planSenderImport([row], [factsOf(w)]);
  const saved = commitPlan(plan, new Set(step.ticked ? [THE_ONLY_ROW] : []));
  const replaced = saved.changes.length > 0;
  w.beforeTheLastSheet = replaced ? { status: w.status, decision: w.decision } : null;
  if (replaced) decide(w, saved.changes[0]!.to, { at: now, via: SET_BY_A_RETURNED_SHEET });
  return { group: plan[0]!.group, replaced };
}

function run(steps: readonly Step[], onSheet: (before: World, sheet: { answer: SheetAnswer; ticked: boolean }, now: number) => void) {
  const w: World = { status: "not_called", decision: null, exports: [], historyLines: [], beforeTheLastSheet: null };
  steps.forEach((step, i) => {
    const now = (i + 1) * 1000;
    if (step.kind === "export") w.exports.push(now);
    else if (step.kind === "undo") undoTheLastSheet(w, now);
    else if (step.kind === "person") {
      if (step.status === w.status) return;
      decide(w, step.status, { at: now, via: step.via });
      w.beforeTheLastSheet = null;
    } else onSheet(w, step, now);
  });
  return w;
}

describe("a returned sheet never replaces a person's newer decision without the tick, however many exports there were", () => {
  it("a status a caller, a manager or the guest set after the guest's first export is a conflict, and stays unless ticked", () => {
    fc.assert(
      fc.property(fc.array(anyStep, { minLength: 1, maxLength: 12 }), (steps) => {
        run(steps, (w, sheet, now) => {
          const decidedByAPerson = w.decision !== null && w.decision.via !== SET_BY_A_RETURNED_SHEET;
          const afterTheFirstExport = decidedByAPerson && w.exports.length > 0 && w.decision!.at > Math.min(...w.exports);
          const before = w.status;
          const { group, replaced } = importSheet(w, sheet, now);
          if (!afterTheFirstExport || sheet.answer === before) return;
          expect(group).toBe("conflict");
          expect(replaced).toBe(sheet.ticked);
        });
      }),
      RUNS,
    );
  });

  it("export, a caller confirms, a second export, then the first export's late reply says declined", () => {
    const seen: string[] = [];
    run(
      [
        { kind: "export" },
        { kind: "person", status: "confirmed", via: null },
        { kind: "export" },
        { kind: "sheet", answer: "declined", ticked: false },
      ],
      (w, sheet, now) => {
        seen.push(importSheet(w, sheet, now).group, w.status);
      },
    );
    expect(seen).toEqual(["conflict", "confirmed"]);
  });

  it("an undo is not a decision: after any steps the status counts as set by whoever set it before the undone sheet, at that time", () => {
    fc.assert(
      fc.property(fc.array(anyStep, { minLength: 1, maxLength: 14 }), (steps) => {
        const w = run(steps, (world, sheet, now) => void importSheet(world, sheet, now));
        const read = factsOf(w);
        expect({ at: read.statusChangedAt, via: read.statusChangedVia }).toEqual(w.decision ?? { at: null, via: null });
      }),
      RUNS,
    );
  });

  it("import, undo, import again: the same sheet is taken again with no tick", () => {
    const seen: string[] = [];
    const sameSheet: Step = { kind: "sheet", answer: "confirmed", ticked: false };
    const w = run([{ kind: "export" }, sameSheet, { kind: "undo" }, sameSheet], (world, sheet, now) => {
      seen.push(importSheet(world, sheet, now).group);
    });
    expect(seen).toEqual(["change", "change"]);
    expect(w.status).toBe("confirmed");
  });

  it("export, the wrong sheet, undo, a second export, the right sheet: the right sheet is taken with no tick", () => {
    const seen: string[] = [];
    const w = run(
      [
        { kind: "export" },
        { kind: "sheet", answer: "declined", ticked: false },
        { kind: "undo" },
        { kind: "export" },
        { kind: "sheet", answer: "confirmed", ticked: false },
      ],
      (world, sheet, now) => {
        seen.push(importSheet(world, sheet, now).group);
      },
    );
    expect(seen).toEqual(["change", "change"]);
    expect(w.status).toBe("confirmed");
  });

  it("an undo gives a caller's earlier decision back its own time: the sheet that would overwrite it still needs the tick", () => {
    const seen: string[] = [];
    run(
      [
        { kind: "export" },
        { kind: "person", status: "confirmed", via: null },
        { kind: "sheet", answer: "declined", ticked: true },
        { kind: "undo" },
        { kind: "sheet", answer: "declined", ticked: false },
      ],
      (world, sheet, now) => {
        seen.push(importSheet(world, sheet, now).group, world.status);
      },
    );
    expect(seen).toEqual(["conflict", "declined", "conflict", "confirmed"]);
  });

  it("a status set before any export, or never set, takes the sender's answer with no tick", () => {
    fc.assert(
      fc.property(
        fc.array(aPersonsDecision, { maxLength: 4 }),
        fc.array(anExport, { minLength: 1, maxLength: 3 }),
        anAnswer,
        (decisions, exports, answer) => {
          run([...decisions, ...exports, { kind: "sheet", answer, ticked: false }], (w, sheet, now) => {
            const before = w.status;
            const { group, replaced } = importSheet(w, sheet, now);
            expect(group).toBe(before === answer ? "already" : "change");
            expect(replaced).toBe(before !== answer);
            expect(w.status).toBe(answer);
          });
        },
      ),
      RUNS,
    );
  });

  it("with one export the rule is the one before: any change after the export, whoever made it, needs the tick", () => {
    fc.assert(
      fc.property(
        aStatus,
        aStatus,
        fc.option(fc.integer({ min: 1, max: 100 }), { nil: null }),
        fc.constantFrom<string | null>(null, "link", "whatsapp", SET_BY_A_RETURNED_SHEET),
        fc.integer({ min: 1, max: 100 }),
        (status, to, statusChangedAt, statusChangedVia, exportedAt) => {
          const asBefore = status !== to && statusChangedAt !== null && statusChangedAt > exportedAt ? "changed_after_export" : null;
          expect(isConflict({ status, statusChangedAt, statusChangedVia, exportedAt, firstExportedAt: exportedAt }, to)).toBe(asBefore);
        },
      ),
      RUNS,
    );
  });

  it("a status a returned sheet set is measured from the guest's last export, as before: the next round's answer needs no tick", () => {
    const seen: string[] = [];
    run(
      [
        { kind: "export" },
        { kind: "sheet", answer: "confirmed", ticked: false },
        { kind: "export" },
        { kind: "sheet", answer: "declined", ticked: false },
      ],
      (w, sheet, now) => {
        seen.push(importSheet(w, sheet, now).group);
      },
    );
    expect(seen).toEqual(["change", "change"]);
  });
});

const OPENING = riyadhAt("2026-12-10", "10:00")!;
const GUEST_IDS = ["g1", "g2", "g3"] as const;
type GuestId = (typeof GUEST_IDS)[number];
type ExportStep =
  | { kind: "export"; guests: GuestId[] }
  | { kind: "handoff"; nth: number }
  | { kind: "cancel"; nth: number }
  | { kind: "wait"; hours: number }
  | { kind: "whatsAppFails"; guest: GuestId }
  | { kind: "cron" };

const anExportStep: fc.Arbitrary<ExportStep> = fc.oneof(
  fc.record({
    kind: fc.constant("export" as const),
    guests: fc.uniqueArray(fc.constantFrom(...GUEST_IDS), { minLength: 1, maxLength: 3 }),
  }),
  fc.record({ kind: fc.constant("handoff" as const), nth: fc.nat({ max: 3 }) }),
  fc.record({ kind: fc.constant("cancel" as const), nth: fc.nat({ max: 3 }) }),
  fc.record({ kind: fc.constant("wait" as const), hours: fc.integer({ min: 1, max: 100 }) }),
  fc.record({ kind: fc.constant("whatsAppFails" as const), guest: fc.constantFrom(...GUEST_IDS) }),
  fc.constant<ExportStep>({ kind: "cron" }),
);

const pendingGuest = (id: GuestId): AutoGuest => ({
  id,
  status: "not_called",
  createdAt: OPENING,
  phone: null,
  email: `${id}@check.example`,
  stopped: false,
  inWindow: false,
  answerVia: null,
});

const NOT_OF_AN_EXPORT = -1;

function exportsWorld(remindAfterHours: number) {
  let now = OPENING;
  const messages: (AutoMessage & { exportNo: number })[] = [];
  const sheetRowsOf = (guestId: GuestId) => messages.filter((m) => m.guestId === guestId && m.channel === OUTSIDE_CHANNEL);
  const failedWhatsAppOf = (guestId: GuestId) => messages.find((m) => m.guestId === guestId && m.channel === "whatsapp");
  const preparedExports = new Set<number>();
  let exportsMade = 0;
  const planNow = () =>
    planAuto({
      now,
      config: {
        ...DEFAULT_AUTO_CONFIG,
        invite: { on: true, channel: "email" },
        remind: { on: true, steps: [{ kind: "hours_after", hours: remindAfterHours }] },
        fallback: { on: true, hours: 6 },
      },
      org: { quietStart: "00:00", quietEnd: "00:00", dailyLimit: 100_000, paused: false },
      event: { status: "active", startsOn: "2027-06-01", startAt: riyadhAt("2027-06-01", "19:00") },
      eventPaused: false,
      consent: true,
      inviteSince: OPENING,
      whatsappOn: false,
      orgUsed: 0,
      eventUsed: 0,
      guests: GUEST_IDS.map(pendingGuest),
      messages,
      marks: new Set(),
    });
  return {
    apply(step: Exclude<ExportStep, { kind: "cron" }>) {
      if (step.kind === "wait") now += step.hours * HOUR_MS;
      else if (step.kind === "whatsAppFails") {
        if (!failedWhatsAppOf(step.guest))
          messages.push({
            id: `wa-${step.guest}`,
            guestId: step.guest,
            channel: "whatsapp",
            kind: "invitation",
            state: "failed",
            errorCode: "131026",
            createdAt: now,
            dedupeKey: null,
            sentAt: null,
            exportNo: NOT_OF_AN_EXPORT,
          });
      } else if (step.kind === "export") {
        const exportNo = exportsMade++;
        preparedExports.add(exportNo);
        for (const guestId of step.guests)
          messages.push({
            id: `m${exportNo}-${guestId}`,
            guestId,
            channel: OUTSIDE_CHANNEL,
            kind: "invitation",
            state: PREPARED,
            errorCode: null,
            createdAt: now,
            dedupeKey: `outside:${exportNo}:${guestId}`,
            sentAt: null,
            exportNo,
          });
      } else if (preparedExports.delete(step.nth)) {
        if (step.kind === "handoff")
          for (const m of messages) if (m.exportNo === step.nth) Object.assign(m, { state: HANDED_OFF, sentAt: now });
        if (step.kind === "cancel") messages.splice(0, messages.length, ...messages.filter((m) => m.exportNo !== step.nth));
      }
    },
    planNow,
    now: () => now,
    handedAt: (guestId: GuestId) => {
      const handed = messages.filter((m) => m.guestId === guestId && m.state === HANDED_OFF).map((m) => m.sentAt!);
      return handed.length ? Math.min(...handed) : null;
    },
    wasSentAnInvitation: (guestId: GuestId) => messages.some((m) => m.guestId === guestId),
    fallbackIsDue: (guestId: GuestId) => {
      const failed = failedWhatsAppOf(guestId);
      const sheets = sheetRowsOf(guestId);
      return Boolean(failed) && !sheets.some((m) => m.state === PREPARED || m.createdAt >= failed!.createdAt);
    },
  };
}

describe("no reminder is planned from an export that was never handed to the sender", () => {
  it("for any exports, handoffs, cancels and cron runs: a reminder goes only to a guest of a handed export, counted from the handoff", () => {
    fc.assert(
      fc.property(fc.integer({ min: 12, max: 72 }), fc.array(anExportStep, { minLength: 1, maxLength: 14 }), (remindAfterHours, steps) => {
        const w = exportsWorld(remindAfterHours);
        for (const step of steps) {
          if (step.kind !== "cron") {
            w.apply(step);
            continue;
          }
          const plan = w.planNow();
          for (const guestId of GUEST_IDS) {
            const handedAt = w.handedAt(guestId);
            const reminderIsDue = handedAt !== null && w.now() >= handedAt + remindAfterHours * HOUR_MS;
            expect(plan.sends.some((x) => x.rule === "remind" && x.guestId === guestId)).toBe(reminderIsDue);
            expect(plan.sends.some((x) => x.rule === "invite" && x.guestId === guestId)).toBe(!w.wasSentAnInvitation(guestId));
          }
        }
      }),
      RUNS,
    );
  });

  it("with failed WhatsApp invitations among them: a fallback email goes only to a guest no prepared sheet holds and no sheet was made for since the failure", () => {
    fc.assert(
      fc.property(fc.array(anExportStep, { minLength: 1, maxLength: 14 }), (steps) => {
        const w = exportsWorld(24);
        for (const step of steps) {
          if (step.kind !== "cron") {
            w.apply(step);
            continue;
          }
          const plan = w.planNow();
          for (const guestId of GUEST_IDS)
            expect(
              plan.sends.some((x) => x.rule === "fallback" && x.guestId === guestId),
              JSON.stringify(steps),
            ).toBe(w.fallbackIsDue(guestId));
        }
      }),
      RUNS,
    );
  });

  it("an export nobody handed over, reminders on, three days later", () => {
    const w = exportsWorld(24);
    w.apply({ kind: "export", guests: ["g1"] });
    w.apply({ kind: "wait", hours: 72 });
    expect(w.planNow().sends.filter((x) => x.guestId === "g1")).toEqual([]);
    w.apply({ kind: "handoff", nth: 0 });
    w.apply({ kind: "wait", hours: 23 });
    expect(w.planNow().sends.filter((x) => x.guestId === "g1")).toEqual([]);
    w.apply({ kind: "wait", hours: 1 });
    expect(w.planNow().sends.filter((x) => x.guestId === "g1")).toMatchObject([{ rule: "remind", kind: "reminder" }]);
  });
});
