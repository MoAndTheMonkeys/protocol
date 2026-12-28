import { describe, expect, it } from "vitest";
import {
  assistantBudget,
  can,
  DEFAULT_MONTHLY_CAP_MICROS,
  eventActionNeeds,
  exportColumns,
  exportFileName,
  exportRows,
  hideContacts,
  isReadOnlyEvent,
  microsToUsd,
  monthWindow,
  needsSecondFactor,
  nextEventStatus,
  RESERVE_MICROS,
  whatsappSummary,
  type ExportGuest,
  type Status,
  type SummaryGuest,
} from "../src/index.ts";

describe("permissions for version 1 core", () => {
  it("lets admins and event managers export, with or without phones", () => {
    for (const role of ["admin", "manager"] as const) {
      expect(can(role, "guest.export")).toBe(true);
      expect(can(role, "guest.exportPhones")).toBe(true);
    }
  });
  it("never lets coordinators or clients export, and never phones", () => {
    for (const role of ["coordinator", "client"] as const) {
      expect(can(role, "guest.export")).toBe(false);
      expect(can(role, "guest.exportPhones")).toBe(false);
    }
  });
  it("closes events for admins and managers, reopens for admins only", () => {
    expect(can("admin", "event.close")).toBe(true);
    expect(can("manager", "event.close")).toBe(true);
    expect(can("coordinator", "event.close")).toBe(false);
    expect(can("admin", "event.reopen")).toBe(true);
    expect(can("manager", "event.reopen")).toBe(false);
    expect(eventActionNeeds("close")).toBe("event.close");
    expect(eventActionNeeds("archive")).toBe("event.close");
    expect(eventActionNeeds("reopen")).toBe("event.reopen");
  });
  it("shows the assistant's usage to admins only", () => {
    expect(can("admin", "assistant.usage")).toBe(true);
    expect(can("manager", "assistant.usage")).toBe(false);
  });
  it("asks admins, and only admins, for the authenticator step", () => {
    expect(needsSecondFactor("admin")).toBe(true);
    for (const role of ["manager", "coordinator", "client", null, undefined] as const) expect(needsSecondFactor(role)).toBe(false);
  });
});

describe("closing and archiving an event", () => {
  it("moves through its life and back with reopen", () => {
    expect(nextEventStatus("active", "close")).toBe("closed");
    expect(nextEventStatus("closed", "archive")).toBe("archived");
    expect(nextEventStatus("active", "archive")).toBe("archived");
    expect(nextEventStatus("closed", "reopen")).toBe("active");
    expect(nextEventStatus("archived", "reopen")).toBe("active");
  });
  it("refuses moves that do not apply", () => {
    expect(nextEventStatus("closed", "close")).toBeNull();
    expect(nextEventStatus("archived", "archive")).toBeNull();
    expect(nextEventStatus("active", "reopen")).toBeNull();
  });
  it("is read only once closed or archived", () => {
    expect(isReadOnlyEvent("closed")).toBe(true);
    expect(isReadOnlyEvent("archived")).toBe(true);
    expect(isReadOnlyEvent("active")).toBe(false);
    expect(isReadOnlyEvent("draft")).toBe(false);
  });
});

const g = (over: Partial<ExportGuest>): ExportGuest => ({
  honorific: "الأستاذ",
  name: "سالم التجريبي",
  position: "مدير",
  entity: "جهة تجريبية",
  phone: "0520999001",
  email: "salem@demo.example",
  typeId: "t1",
  status: "confirmed",
  sessionId: "s1",
  seats: 2,
  stars: 3,
  notes: null,
  ...over,
});
const typeNames: Record<string, string> = { t1: "الضيوف" };
const sessionNames: Record<string, string> = { s1: "الحفل" };
const names = {
  typeName: (id: string) => typeNames[id],
  sessionName: (id: string) => sessionNames[id],
  statusName: (s: string) => (s === "confirmed" ? "مؤكد" : s),
};

describe("Excel export", () => {
  it("has phone and email columns only with phones", () => {
    expect(exportColumns(true)).toContain("phone");
    expect(exportColumns(true)).toContain("email");
    expect(exportColumns(false)).not.toContain("phone");
    expect(exportColumns(false)).not.toContain("email");
  });
  it("carries names, words for type, status and session, and seats", () => {
    const { rows } = exportRows([g({})], { withPhones: true, ...names });
    expect(rows[0]).toMatchObject({
      name: "سالم التجريبي",
      phone: "0520999001",
      type: "الضيوف",
      status: "مؤكد",
      session: "الحفل",
      seats: 2,
    });
  });
  it("leaves no phone or email anywhere without phones, notes included", () => {
    const { rows } = exportRows([g({ notes: "اتصل على 0520 999 002 أو salem@demo.example", position: "مدير ٠٥٢٠٩٩٩٠٠٣" })], {
      withPhones: false,
      ...names,
    });
    const all = JSON.stringify(rows);
    expect(all).not.toMatch(/0520/);
    expect(all).not.toMatch(/٠٥٢٠/);
    expect(all).not.toContain("@");
    expect(rows[0]!.phone).toBeUndefined();
    expect(rows[0]!.notes).toBe("اتصل على [phone] أو [email]");
  });
  it("keeps short numbers such as years and counts", () => {
    expect(hideContacts("دورة 2025-2026، 12 مقعدا")).toBe("دورة 2025-2026، 12 مقعدا");
  });
  it("names the file after the event", () => {
    expect(exportFileName("حفل زفاف (تجريبي)", "2026-12-05")).toBe("حفل-زفاف-تجريبي-2026-12-05.xlsx");
  });
});

describe("WhatsApp summary", () => {
  const labels = {
    names: (n: number) => `${n} أسماء`,
    seats: (n: number) => `${n} مقاعد`,
    status: (s: Status) => (s === "confirmed" ? "مؤكد" : s),
  };
  const list: SummaryGuest[] = [
    { honorific: "معالي", name: "خالد التجريبي", position: "وزير", entity: "وزارة تجريبية", seats: 3, status: "confirmed" },
    { honorific: null, name: "منى المثال", position: null, entity: null, seats: 1, status: "confirmed" },
  ];
  it("gives the title, the filters, the counts and one line per guest", () => {
    const text = whatsappSummary({ title: "حفل زفاف (تجريبي)", subtitle: "الرياض", filters: ["الضيوف", "مؤكد"], guests: list, labels });
    expect(text.split("\n")).toEqual([
      "*حفل زفاف (تجريبي)*",
      "الرياض",
      "الضيوف · مؤكد",
      "2 أسماء · 4 مقاعد",
      "",
      "1. معالي خالد التجريبي، وزير، وزارة تجريبية (3 مقاعد)",
      "2. منى المثال",
    ]);
  });
  it("never carries a phone or an email, even typed into a name or position", () => {
    const text = whatsappSummary({
      title: "فعالية",
      filters: [],
      guests: [{ ...list[1]!, name: "منى 0520999004", position: "mona@demo.example" }],
      labels,
    });
    expect(text).not.toMatch(/0520999004/);
    expect(text).not.toContain("@");
  });
});

describe("assistant monthly cap", () => {
  it("counts the month in Riyadh time", () => {
    const alreadyFirstOfDecemberInRiyadh = Date.UTC(2026, 10, 30, 22, 0);
    const w = monthWindow(alreadyFirstOfDecemberInRiyadh);
    expect(w.from).toBe(Date.UTC(2026, 10, 30, 21, 0));
    expect(w.to).toBe(Date.UTC(2026, 11, 31, 21, 0));
  });
  it("allows a call while the cap holds a reserve", () => {
    const b = assistantBudget({ capMicros: 20_000_000, spentMicros: 3_200_000, running: 0 });
    expect(b.allowed).toBe(true);
    expect(b.remainingMicros).toBe(16_800_000);
    expect(microsToUsd(b.spentMicros)).toBe(3.2);
  });
  it("refuses once spent and running calls reach the cap", () => {
    expect(assistantBudget({ capMicros: 20_000_000, spentMicros: 19_600_000, running: 0 }).allowed).toBe(false);
    expect(assistantBudget({ capMicros: 2_000_000, spentMicros: 0, running: 4 }).allowed).toBe(false);
    expect(assistantBudget({ capMicros: 2_000_000, spentMicros: 0, running: 3 }).allowed).toBe(true);
    expect(assistantBudget({ capMicros: 0, spentMicros: 0, running: 0 }).allowed).toBe(false);
  });
  it("falls back to the default cap", () => {
    expect(assistantBudget({ capMicros: null, spentMicros: 0, running: 0 }).capMicros).toBe(DEFAULT_MONTHLY_CAP_MICROS);
    expect(RESERVE_MICROS).toBeGreaterThan(200_000);
  });
});
