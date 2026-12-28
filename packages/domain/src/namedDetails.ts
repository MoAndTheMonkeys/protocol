import {
  cleanDetailDef,
  detailByLabel,
  MAX_DETAIL_LABEL,
  MAX_DETAILS_PER_ORG,
  type DetailDef,
  type DetailInput,
  type DetailShow,
} from "./details.ts";
import { fixedFieldOf, type ImportField } from "./importMap.ts";

export const NAMED_DETAIL_SHOW: DetailShow = { list: true, filter: false, import: true, report: false };
export const MAX_NAMED_DETAILS = 10;
export const NAMED_DETAIL_PREFIX = "new:";
const MAX_REF_CHARS = 80;

const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const tidy = (s: string) => s.replace(DIRECTION_MARKS, "").replace(/\s+/g, " ").trim();

export type NamedLabelError = "label_not_text" | "label_empty" | "label_too_long" | "label_fixed_field";

export function readNamedLabel(raw: unknown): { ok: true; label: string } | { ok: false; error: NamedLabelError; field?: ImportField } {
  if (typeof raw !== "string") return { ok: false, error: "label_not_text" };
  const label = tidy(raw);
  if (!label) return { ok: false, error: "label_empty" };
  if (label.length > MAX_DETAIL_LABEL) return { ok: false, error: "label_too_long" };
  const field = fixedFieldOf(label);
  if (field) return { ok: false, error: "label_fixed_field", field };
  return { ok: true, label };
}

const hasArabicLetter = (label: string) => /\p{Script=Arabic}/u.test(label);

const namedInput = (label: string) => ({
  labelAr: label,
  labelEn: hasArabicLetter(label) ? null : label,
  kind: "text" as const,
  choices: [],
  required: false,
  show: NAMED_DETAIL_SHOW,
});

export function draftNamedDetail(ref: string, label: string, sort: number): DetailDef {
  const d = namedInput(tidy(label));
  return {
    id: ref,
    key: "",
    labelAr: d.labelAr,
    labelEn: d.labelEn,
    kind: "text",
    choices: [],
    required: false,
    show: { ...NAMED_DETAIL_SHOW },
    sort,
    archived: false,
  };
}

export type NamedDetailRequest = { ref: string; label: string } | { id: string };
export const namedRefOf = (r: NamedDetailRequest) => ("id" in r ? r.id : r.ref);

export function cleanNamedDetails(input: unknown): { ok: true; named: NamedDetailRequest[] } | { ok: false; error: string } {
  if (input === undefined || input === null) return { ok: true, named: [] };
  if (!Array.isArray(input)) return { ok: false, error: "not_a_list" };
  if (input.length > MAX_NAMED_DETAILS) return { ok: false, error: "too_many_named" };
  const named: NamedDetailRequest[] = [];
  for (const x of input) {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const ref = typeof r.id === "string" ? r.id : typeof r.ref === "string" && r.ref.startsWith(NAMED_DETAIL_PREFIX) ? r.ref : "";
    if (!ref || ref.length > MAX_REF_CHARS || named.some((o) => namedRefOf(o) === ref)) return { ok: false, error: "ref_invalid" };
    if (typeof r.id === "string") {
      named.push({ id: r.id });
      continue;
    }
    const label = readNamedLabel(r.label);
    if (!label.ok) return { ok: false, error: label.error };
    named.push({ ref, label: label.label });
  }
  return { ok: true, named };
}

export type NamedDetailPlan = {
  target: Record<string, { id: string } | { create: number }>;
  create: DetailInput[];
};

export function planNamedDetails(
  requests: NamedDetailRequest[],
  library: DetailDef[],
): { ok: true; plan: NamedDetailPlan } | { ok: false; error: string } {
  const plan: NamedDetailPlan = { target: {}, create: [] };
  const keys = library.map((d) => d.key);
  for (const r of requests) {
    if ("id" in r) {
      if (!library.some((d) => d.id === r.id && !d.archived)) return { ok: false, error: "detail_unknown" };
      plan.target[r.id] = { id: r.id };
      continue;
    }
    const had = detailByLabel(r.label, library);
    if (had) {
      plan.target[r.ref] = { id: had.id };
      continue;
    }
    const twin = plan.create.findIndex((d) => detailByLabel(r.label, [{ ...d, archived: false }]));
    if (twin >= 0) {
      plan.target[r.ref] = { create: twin };
      continue;
    }
    const res = cleanDetailDef(namedInput(r.label), { takenKeys: keys });
    if (!res.ok) return res;
    keys.push(res.def.key);
    plan.target[r.ref] = { create: plan.create.length };
    plan.create.push(res.def);
  }
  if (library.length + plan.create.length > MAX_DETAILS_PER_ORG) return { ok: false, error: "too_many_details" };
  return { ok: true, plan };
}

export function sharedTarget(keys: Iterable<string>, idOf: Record<string, string>): { id: string; refs: string[] } | null {
  const by = new Map<string, string[]>();
  for (const k of new Set(keys)) {
    const id = idOf[k] ?? k;
    by.set(id, [...(by.get(id) ?? []), k]);
  }
  for (const [id, refs] of by) if (refs.length > 1) return { id, refs: refs.sort() };
  return null;
}
