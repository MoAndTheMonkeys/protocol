import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ExportHandoff, SendView } from "@protocol/domain";
import { wordsLoaded } from "./words.ts";

vi.hoisted(() => {
  (globalThis as { window?: unknown }).window ??= globalThis;
});

const MADE_AT = Date.UTC(2026, 11, 1, 9);
const exportWith = (handoff: ExportHandoff, more: Partial<SendView> = {}): SendView => ({
  id: "x1",
  channel: "outside",
  kind: "invitation",
  state: handoff.state === "cancelled" ? "cancelled" : "done",
  runAt: null,
  queued: 3,
  skipped: 0,
  guests: null,
  errorCode: null,
  createdBy: "مديرة تجريبية",
  createdAt: MADE_AT,
  doneAt: MADE_AT,
  result: null,
  failed: 0,
  withdrawn: 0,
  handoff,
  ...more,
});

async function draw(lang: "ar" | "en", x: SendView, canAct = true) {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "protocol:lang" ? lang : null), setItem: () => undefined });
  const { t } = await wordsLoaded();
  const { ExportLine, exportStepSaid } = await import("../src/pages/invites/SenderExport.tsx");
  const html = renderToStaticMarkup(<ExportLine eventId="e1" x={x} canAct={canAct} onChanged={() => undefined} toast={() => undefined} />);
  return { html, buttons: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]), t, exportStepSaid };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the Invitations screen says whether an export was handed to the sender", () => {
  const WORDS = {
    ar: {
      handOff: "سُلّم لجهة الإرسال",
      cancel: "إلغاء هذا التصدير",
      cancelTheRest: "إلغاء دعوات البقية",
      prepared: "أُعدّ ولم يُسلَّم بعد",
      cancelled: "ألغي التصدير",
    },
    en: {
      handOff: "Handed to the sender",
      cancel: "Cancel this export",
      cancelTheRest: "Cancel the other invitations",
      prepared: "Prepared, not handed over yet",
      cancelled: "Export cancelled",
    },
  } as const;
  const NOBODY_ANSWERED: ExportHandoff = { state: "prepared", at: null, by: null, prepared: 3, proven: 0 };
  const ONE_ANSWERED: ExportHandoff = { state: "prepared", at: null, by: null, prepared: 2, proven: 1 };

  for (const lang of ["ar", "en"] as const) {
    const w = WORDS[lang];
    it(`${lang}: a prepared export reads prepared and offers the handoff and the cancel`, async () => {
      const { html, buttons, t } = await draw(lang, exportWith(NOBODY_ANSWERED));
      expect(html).toContain(w.prepared);
      expect(buttons).toEqual([w.handOff, w.cancel]);
      expect(html).not.toContain(t.sndAnswersCameBack(0, 3));
    });

    it(`${lang}: once an answer came back from it, a prepared export says for how many, and still offers the handoff and a cancel of the others`, async () => {
      const { html, buttons, t } = await draw(lang, exportWith(ONE_ANSWERED));
      expect(buttons).toEqual([w.handOff, w.cancelTheRest]);
      expect(html).toContain(t.sndAnswersCameBack(1, 2));
      expect(html).not.toMatch(/cannot be cancelled|ولا يلغى/);
    });

    it(`${lang}: a handed off export names who confirmed it and when, with no action`, async () => {
      const { html, buttons, t } = await draw(
        lang,
        exportWith({ state: "handed_off", at: MADE_AT + 3_600_000, by: "مدير التسليم", prepared: 0, proven: 3 }),
      );
      expect(html).toContain(t.sndHandoffState.handed_off);
      expect(html).toContain("مدير التسليم");
      expect(buttons).toEqual([]);
    });

    it(`${lang}: a cancelled export reads cancelled, with no action`, async () => {
      const { html, buttons, t } = await draw(lang, exportWith({ state: "cancelled", at: null, by: null, prepared: 0, proven: 0 }));
      expect(html).toContain(w.cancelled);
      expect(html).not.toContain(t.sndCancelKept(0));
      expect(buttons).toEqual([]);
    });

    it(`${lang}: an export cancelled after an answer came back says whose invitation stays`, async () => {
      const { html, buttons, t } = await draw(lang, exportWith({ state: "cancelled", at: null, by: null, prepared: 0, proven: 1 }));
      expect(html).toContain(w.cancelled);
      expect(html).toContain(t.sndCancelKept(1));
      expect(buttons).toEqual([]);
    });

    it(`${lang}: a person who may not export, or a closed event, sees the state and no action`, async () => {
      const { html, buttons } = await draw(lang, exportWith(NOBODY_ANSWERED), false);
      expect(html).toContain(w.prepared);
      expect(buttons).toEqual([]);
    });

    it(`${lang}: a second cancel, sent before the screen showed the first, removed nothing and says the export was already cancelled`, async () => {
      const { t, exportStepSaid } = await draw(lang, exportWith(ONE_ANSWERED));
      const cancelled: ExportHandoff = { state: "cancelled", at: null, by: null, prepared: 0, proven: 1 };
      expect(exportStepSaid("cancel", { handoff: cancelled, removed: 2, kept: 1 })).toBe(t.sndExportCancelledToast(2, 1));
      expect(exportStepSaid("cancel", { handoff: cancelled, removed: 0, kept: 1 })).toBe(t.sndHandoffError.export_cancelled);
      expect(exportStepSaid("cancel", { handoff: cancelled, removed: 0, kept: 0 })).toBe(t.sndHandoffError.export_cancelled);
      expect(exportStepSaid("handoff", { handoff: { ...cancelled, state: "handed_off" } })).toBe(t.sndHandedOffToast);
    });

    it(`${lang}: the cancel's message says how many invitations went and how many stay`, async () => {
      const { t } = await draw(lang, exportWith(NOBODY_ANSWERED));
      expect(t.sndExportCancelledToast(2, 1)).toMatch(lang === "ar" ? /ضيفين.*ضيف واحد/ : /2 guests.*1 guest/);
      expect(t.sndExportCancelledToast(3, 0)).not.toMatch(lang === "ar" ? /بقيت/ : /stay/);
    });
  }
});
