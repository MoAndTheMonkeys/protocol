import { hasTwoLetters, type ImportCandidate, type Mapping, type Named } from "./importMap.ts";
import { feminineHonorific, HONORIFIC_WORDS, isWomansName, splitTitleOnly } from "./honorifics.ts";
import {
  collapseSpaces as cellText,
  GUEST_NAME_LIMIT,
  GUEST_SEATS_LIMIT,
  isValidPhone,
  latinDigits,
  nameKey,
  normalizeArabic,
  normalizePhone,
  oneLine,
} from "./normalize.ts";
import type { LaidRow } from "./smartMap.ts";
import { masked, maskedCtx, nameBehind, type SmartCtx, leaksContact, maskContacts } from "./smartModel.ts";

const TIDY_FIELDS = new Set<string>(["name", "honorific", "position", "entity", "type", "session", "seats", "notes", "phone"]);

export type TidyInputRow = { id: number; section?: string; cells: Record<string, string> };

export function tidyInput(rows: LaidRow[], mapping: Mapping, alsoHoldsHeaders: string[] = []): TidyInputRow[] {
  const cols = Object.keys(mapping).filter((h) => TIDY_FIELDS.has(mapping[h]!) || alsoHoldsHeaders.includes(h));
  return rows.map((r) => {
    const cells: Record<string, string> = {};
    for (const h of cols) {
      if (mapping[h] === "type" && h === r.section) continue;
      const v = masked(r.cells[h]);
      if (v) cells[h] = v;
    }
    return { id: r.row, ...(r.section ? { section: masked(r.section) } : {}), cells };
  });
}

export const TIDY_SYSTEM = `You tidy rows of an event's guest list for a protocol team in Saudi Arabia. Names are in Arabic or English.
You get the event's categories and sessions, the app field each column was mapped to (columns), and rows: id, the section title the row sits under (if any), and its cells by column header. Phone numbers and emails are hidden as [phone] and [email].
Take each field from its own column. Split a cell only when it mixes several things; never copy one column's text into another field (the category column's words are not a position).
Return exactly one entry per input row, with the same id. For each person in the row:
- honorific: the titles before the name (معالي، سعادة، صاحب السمو، الدكتور، المهندس، الأستاذ، الشيخ، اللواء، Dr., Mr., H.E. ...). Write Arabic short forms in full: د. → الدكتور، م. → المهندس، أ. → الأستاذ (الدكتورة, المهندسة, الأستاذة for a woman). Keep English titles as written. "" if none.
- name: the person's name only, exactly as written: no titles, no position, no notes. Never translate, re-spell or complete a name.
- position and entity: as written in the row. Split them out of a cell that combines name, title and position. "" if the row has none.
- category: one of the event's categories that the row supports: its category cell, its section title, or (if neither) its honorific and position (for example معالي or a minister fits an excellencies category). Match English or differently worded category names to the event's own. "" if none fits.
- session: one of the event's sessions if the row names one, else "".
- seats: the number of seats the row asks for, reading words such as شخصان = 2; 0 if the row gives none.
- notes: the row's notes, plus note words written inside the phone or name cell (such as "مكتب" or "مع مرافق"). Never a phone number or email.
Two people in one cell (such as "فلان وفلان" or "A & B"): return two people, each with their own honorific and name; never more than two. Copy a shared position, entity, category to both only when it is written once for both.
A delegation or organisation invited without a person's name (such as «وفد شركة ...» or «ممثل الجهة») is a guest: use that text as the name.
A row that is not a guest (a total, a repeated header, a note line): no people, reason "not_a_guest". A row with no readable name: no people, reason "no_name".
unclear: true when you are not sure of the row; give the reason. Never invent a name, title, position, entity or note that the row does not hold. Never output phone numbers or emails.`;

export const TIDY_REASONS = ["", "two_people", "no_name", "not_a_guest", "category", "seats", "name", "other"] as const;

export function tidySchema(event: SmartCtx) {
  const ctx = maskedCtx(event);
  return {
    type: "object",
    additionalProperties: false,
    required: ["rows"],
    properties: {
      rows: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "people", "unclear", "reason"],
          properties: {
            id: { type: "integer" },
            people: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["honorific", "name", "position", "entity", "category", "session", "seats", "notes"],
                properties: {
                  honorific: { type: "string" },
                  name: { type: "string" },
                  position: { type: "string" },
                  entity: { type: "string" },
                  category: { type: "string", enum: ["", ...ctx.categories] },
                  session: { type: "string", enum: ["", ...ctx.sessions] },
                  seats: { type: "integer" },
                  notes: { type: "string" },
                },
              },
            },
            unclear: { type: "boolean" },
            reason: { type: "string", enum: [...TIDY_REASONS] },
          },
        },
      },
    },
  } as const;
}

export function tidyColumns(rows: TidyInputRow[], mapping: Mapping): Record<string, string> {
  const sent = new Set(rows.flatMap((r) => Object.keys(r.cells)));
  return Object.fromEntries([...sent].map((h) => [h, mapping[h] ?? "ignore"]));
}

export function tidyUserContent(rows: TidyInputRow[], event: SmartCtx, columns: Record<string, string> = {}): string {
  const ctx = maskedCtx(event);
  return JSON.stringify({ eventCategories: ctx.categories, eventSessions: ctx.sessions, columns, rows });
}

export type TidyPerson = {
  honorific: string;
  name: string;
  position: string;
  entity: string;
  category: string;
  session: string;
  seats: number | null;
  notes: string;
};
export type TidyRow = {
  id: number;
  people: TidyPerson[];
  unclear: boolean;
  reason: string;
  noAnswer: boolean;
  guards: string[];
};

const TITLE_WORDS = new Set(
  [
    ...HONORIFIC_WORDS.flatMap((w) => w.text.split(" ")),
    "الدكتور",
    "الدكتورة",
    "المهندس",
    "المهندسة",
    "الأستاذ",
    "الأستاذة",
    "الشيخ",
    "الشيخة",
    "الأمير",
    "الأميرة",
    "السيد",
    "السيدة",
    "dr",
    "mr",
    "mrs",
    "ms",
    "miss",
    "eng",
    "prof",
    "he",
    "h.e",
    "sheikh",
    "his",
    "her",
    "excellency",
    "highness",
  ].map((w) => normalizeArabic(w).replace(/[.]/g, "")),
);

function words(s: string): string[] {
  return normalizeArabic(s)
    .replace(/[.,،؛:;/\\()[\]"'«»\-_&+|]+/g, " ")
    .replace(/(^|\s)ابن(?=\s|$)/g, "$1بن")
    .split(" ")
    .filter(Boolean);
}

function inSource(w: string, src: Set<string>, srcJoined: string): boolean {
  if (src.has(w)) return true;
  if (src.has("و" + w) || src.has("ال" + w)) return true;
  return w.length >= 3 && srcJoined.includes(w);
}

const CONNECTIVES = new Set(["و", "في", "من", "الى", "على", "عن", "and", "of", "the", "in", "for", "at", "-"]);

function sourceHolds(text: string, src: Set<string>, srcJoined: string, opts: { titles?: boolean; share?: number } = {}): boolean {
  const ws = words(text).filter((w) => !CONNECTIVES.has(w));
  if (!ws.length) return true;
  const ok = ws.filter((w) => inSource(w, src, srcJoined) || (opts.titles && TITLE_WORDS.has(w.replace(/[.]/g, "")))).length;
  return ok / ws.length >= (opts.share ?? 1);
}

function stripContacts(s: string, guards: string[]): string {
  const cleaned = s.replace(/\[(phone|email)\]/gi, " ");
  const out = leaksContact(cleaned) ? maskContacts(cleaned).replace(/\[(phone|email)\]/g, " ") : cleaned;
  if (out !== s && !guards.includes("contact_removed")) guards.push("contact_removed");
  return out.replace(/\s+/g, " ").trim();
}

export function checkTidyAnswer(answer: unknown, sent: TidyInputRow[], ctx: SmartCtx): TidyRow[] {
  const raw =
    answer && typeof answer === "object" && Array.isArray((answer as { rows?: unknown }).rows) ? (answer as { rows: unknown[] }).rows : [];
  const byId = new Map<number, Record<string, unknown>>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const id = Number((r as { id?: unknown }).id);
    if (!Number.isInteger(id) || byId.has(id)) continue;
    byId.set(id, r as Record<string, unknown>);
  }
  return sent.map((s): TidyRow => {
    const r = byId.get(s.id);
    const none = (reason: string, guards: string[] = []): TidyRow => ({
      id: s.id,
      people: [],
      unclear: true,
      reason,
      noAnswer: true,
      guards,
    });
    if (!r) return none("other", ["no_answer"]);
    const srcText = [s.section ?? "", ...Object.values(s.cells)].join(" ");
    const src = new Set(words(srcText));
    const srcJoined = words(srcText).join(" ");
    const people = Array.isArray(r.people) ? r.people : [];
    const reason = (TIDY_REASONS as readonly string[]).includes(String(r.reason)) ? String(r.reason) : "other";
    if (people.length > 2) return none(reason, ["too_many_people"]);
    const guards: string[] = [];
    const out: TidyPerson[] = [];
    for (const p of people as Record<string, unknown>[]) {
      if (!p || typeof p !== "object") continue;
      const name = stripContacts(cellText(p.name), guards);
      if (!hasTwoLetters(name) || !sourceHolds(name, src, srcJoined)) {
        guards.push("invented_name");
        continue;
      }
      let honorific = stripContacts(oneLine(p.honorific, 80), guards);
      if (honorific && !sourceHolds(honorific, src, srcJoined, { titles: true })) {
        guards.push("invented_honorific");
        honorific = "";
      }
      let position = stripContacts(oneLine(p.position, 200), guards);
      if (position && !sourceHolds(position, src, srcJoined, { share: 0.8 })) {
        guards.push("invented_position");
        position = "";
      }
      let entity = stripContacts(oneLine(p.entity, 200), guards);
      if (entity && !sourceHolds(entity, src, srcJoined, { share: 0.8 })) {
        guards.push("invented_entity");
        entity = "";
      }
      let notes = stripContacts(oneLine(p.notes, 500), guards);
      if (notes && !sourceHolds(notes, src, srcJoined, { share: 0.8 })) {
        guards.push("invented_notes");
        notes = "";
      }
      const category = nameBehind(p.category, ctx.categories);
      const session = nameBehind(p.session, ctx.sessions);
      const n = Number(p.seats);
      const seats = Number.isInteger(n) && n >= 1 && n <= GUEST_SEATS_LIMIT ? n : null;
      out.push({ honorific, name, position, entity, category, session, seats, notes });
    }
    const everyoneRefused = people.length > 0 && !out.length;
    if (everyoneRefused) return none(reason || "name", guards);
    return {
      id: s.id,
      people: out,
      unclear: r.unclear === true || guards.some((g) => g.startsWith("invented")),
      reason,
      noAnswer: false,
      guards,
    };
  });
}

const EACH_PHONE_IN_A_CELL = /\+?\d[\d\s\-().]{6,}\d/g;

export function phonesIn(text: unknown): string[] {
  const t = latinDigits(cellText(text));
  const found = t.match(EACH_PHONE_IN_A_CELL) ?? [];
  return found.map((m) => normalizePhone(m)).filter(isValidPhone);
}

export type AiChange =
  "honorific" | "name" | "position" | "entity" | "category" | "session" | "seats" | "notes" | "split" | "not_a_guest" | "unclear";

export type SmartRow = {
  base: ImportCandidate;
  proposed: ImportCandidate[] | null;
  changes: AiChange[];
  unclear: boolean;
  reason: string;
  guards: string[];
};

const same = (a: string, b: string) => normalizeArabic(a) === normalizeArabic(b);

export function proposeRow(
  base: ImportCandidate,
  tidy: TidyRow | undefined,
  rowCells: Record<string, unknown>,
  mapping: Mapping,
  ctx: { types: Named[]; sessions: Named[] },
): SmartRow {
  const nameTooLongToHaveBeenSentWhole = base.name.length > GUEST_NAME_LIMIT;
  if (nameTooLongToHaveBeenSentWhole) {
    return { base, proposed: null, changes: [], unclear: false, reason: "", guards: [] };
  }
  if (!tidy || tidy.noAnswer) {
    return {
      base,
      proposed: null,
      changes: tidy ? ["unclear"] : [],
      unclear: !!tidy,
      reason: tidy?.reason ?? "",
      guards: tidy?.guards ?? [],
    };
  }
  if (!tidy.people.length) {
    const rulesReadAPerson = !base.problems.includes("missing_name");
    return {
      base,
      proposed: null,
      changes: rulesReadAPerson ? ["not_a_guest"] : [],
      unclear: rulesReadAPerson,
      reason: tidy.reason,
      guards: tidy.guards,
    };
  }
  const phoneCol = Object.keys(mapping).find((h) => mapping[h] === "phone");
  const phones = phoneCol ? phonesIn(rowCells[phoneCol]) : [];
  const two = tidy.people.length === 2;
  const typeId = (name: string) => ctx.types.find((t) => t.name === name)?.id ?? null;
  const sessionId = (name: string) => ctx.sessions.find((t) => t.name === name)?.id ?? null;
  const keepRuledUnlessHeld = (ai: string, ruled: string) => {
    if (!ruled) return ai;
    if (!ai) return ruled;
    return normalizeArabic(ai).includes(normalizeArabic(ruled)) ? ai : ruled;
  };
  const proposed = tidy.people.map((p, i): ImportCandidate => {
    const title = p.honorific ? splitTitleOnly(p.honorific) : null;
    let honorific = title ? (title.allTitle ? title.honorific : p.honorific) : "";
    if (honorific && isWomansName(p.name)) honorific = feminineHonorific(honorific);
    const phone = two ? (phones.length === 2 ? phones[i]! : i === 0 ? base.phone : "") : base.phone || phones[0] || "";
    const problems = base.problems.filter((x) => x !== "missing_name" && !(x === "seats_out_of_range" && p.seats !== null));
    return {
      ...base,
      honorific,
      name: p.name,
      nameKey: nameKey(p.name),
      position: i === 0 ? keepRuledUnlessHeld(p.position, base.position) : p.position,
      entity: i === 0 ? keepRuledUnlessHeld(p.entity, base.entity) : p.entity,
      phone,
      email: i === 0 ? base.email : "",
      typeId: p.category ? (typeId(p.category) ?? base.typeId) : base.typeId,
      sessionId: p.session ? (sessionId(p.session) ?? base.sessionId) : base.sessionId,
      seats: p.seats ?? (two ? 1 : base.seats),
      notes: i === 0 ? keepRuledUnlessHeld(p.notes, base.notes) : p.notes,
      problems,
      changes: [...base.changes.filter((c) => c !== "title_split")],
    };
  });
  const first = proposed[0]!;
  const changes: AiChange[] = [];
  if (two) changes.push("split");
  if (!same(first.honorific, base.honorific)) changes.push("honorific");
  if (!same(first.name, base.name)) changes.push("name");
  if (!same(first.position, base.position)) changes.push("position");
  if (!same(first.entity, base.entity)) changes.push("entity");
  if (first.typeId !== base.typeId) changes.push("category");
  if (first.sessionId !== base.sessionId) changes.push("session");
  if (first.seats !== base.seats) changes.push("seats");
  if (!same(first.notes, base.notes)) changes.push("notes");
  if (tidy.unclear) changes.push("unclear");
  return { base, proposed, changes, unclear: tidy.unclear, reason: tidy.reason, guards: tidy.guards };
}

export function chooseRows(rows: SmartRow[], accepted: (i: number) => boolean): ImportCandidate[] {
  return rows.flatMap((r, i) => (r.proposed && r.changes.length && accepted(i) ? r.proposed : [r.base]));
}
