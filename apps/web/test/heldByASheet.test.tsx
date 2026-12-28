import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Guest } from "@protocol/domain";
import { wordsLoaded } from "./words.ts";

vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
});

const guest = (id: string): Guest => ({
  id,
  eventId: "e1",
  honorific: null,
  name: `ضيف تجريبي ${id}`,
  position: null,
  entity: null,
  phone: "0520990001",
  email: `${id}@check.example`,
  typeId: null,
  status: "not_called",
  sessionId: null,
  seats: 1,
  stars: 0,
  notes: null,
  answerVia: null,
  details: {},
  version: 1,
  deleted: false,
  updatedAt: 1,
  updatedByName: null,
  needsCall: false,
});

async function screenIn(lang: "ar" | "en") {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  const { t } = await wordsLoaded();
  const { ReachNotes, sentText } = await import("../src/pages/invites/compose.tsx");
  const notes = (heldByASheet: Guest[], kind: "invitation" | "reminder") =>
    renderToStaticMarkup(
      <ReachNotes
        r={{ send: [guest("g3")], heldByASheet, noAddress: [], stopped: [], already: [], notWaiting: [], fallback: [] }}
        channel="email"
        kind={kind}
      />,
    ).replaceAll("&#x27;", "'");
  return { t, notes, sentText };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("a guest in a sender's sheet not handed over is left out of a send, and the screen says so", () => {
  const WORDS = {
    ar: /ملف لجهة الإرسال لم يُسلَّم بعد \(ضيفان\)\. ألغ ذلك الملف لدعوتهم بطريقة أخرى\./,
    en: /in a sender's sheet not handed over yet \(2 guests\)\. Cancel that sheet to invite them another way\./,
  } as const;

  for (const lang of ["ar", "en"] as const) {
    it(`${lang}: the send step says how many guests a sheet holds back and how to invite them another way`, async () => {
      const { notes, t } = await screenIn(lang);
      const html = notes([guest("g1"), guest("g2")], "invitation");
      expect(html).toMatch(WORDS[lang]);
      expect(html).toContain(t.reachHeldByASheet(t.guestsN(2)));
    });

    it(`${lang}: no such note when no sheet holds a chosen guest, nor on a reminder`, async () => {
      const { notes } = await screenIn(lang);
      expect(notes([], "invitation")).toBe("");
      expect(notes([guest("g1")], "reminder")).toBe("");
    });

    it(`${lang}: after a send, the guests a sheet took on the way are named apart from the ones sent to before`, async () => {
      const { sentText, t } = await screenIn(lang);
      const said = sentText({ queued: 3, skipped: 1, heldByASheet: 2, scheduled: null });
      expect(said).toContain(t.sentResult(t.guestsN(3)));
      expect(said).toContain(t.skippedNote(t.guestsN(1)));
      expect(said).toMatch(WORDS[lang]);
      expect(sentText({ queued: 3, skipped: 0, heldByASheet: 0, scheduled: null })).toBe(t.sentResult(t.guestsN(3)));
    });

    it(`${lang}: the note has no em or en dash`, async () => {
      const { t } = await screenIn(lang);
      expect(t.reachHeldByASheet(t.guestsN(5))).not.toMatch(/[\u2013\u2014]/);
    });
  }
});
