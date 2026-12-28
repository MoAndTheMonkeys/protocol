import { and, asc, eq, isNull } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  cleanStatusWords,
  DEFAULT_SETTINGS,
  isDetailKind,
  readSetup,
  STANDARD_STATUS_WORDS,
  STANDARD_STATUS_WORDS_EN,
  starterKinds,
  type CategoryData,
  type DetailDef,
  type EventKindData,
  type OrgSettings,
  type StatusWords,
} from "@protocol/domain";
import type { DB } from "./context.ts";

const parsedOr = (text: string, fallback: unknown): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fallback;
  }
};

const list = (text: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function toDetail(r: InferSelectModel<typeof s.guestDetail>): DetailDef {
  return {
    id: r.id,
    key: r.key,
    labelAr: r.labelAr,
    labelEn: r.labelEn,
    kind: isDetailKind(r.kind) ? r.kind : "text",
    choices: list(r.choices),
    required: r.required,
    show: { list: r.showList, filter: r.showFilter, import: r.showImport, report: r.showReport },
    sort: r.sort,
    archived: r.archivedAt !== null,
  };
}

export const toCategory = (r: InferSelectModel<typeof s.guestCategory>): CategoryData => ({
  id: r.id,
  name: r.name,
  nameEn: r.nameEn,
  color: r.color,
  sort: r.sort,
  archived: r.archivedAt !== null,
});

export const toKind = (r: InferSelectModel<typeof s.eventKind>): EventKindData => ({
  id: r.id,
  key: r.key,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  sessions: list(r.sessions),
  categories: list(r.categories),
  details: list(r.details),
  sort: r.sort,
  archived: r.archivedAt !== null,
});

export async function categoriesOf(db: DB, orgId: string): Promise<CategoryData[]> {
  const rows = await db
    .select()
    .from(s.guestCategory)
    .where(eq(s.guestCategory.orgId, orgId))
    .orderBy(asc(s.guestCategory.sort), asc(s.guestCategory.createdAt));
  return rows.map(toCategory);
}

export async function detailsOf(db: DB, orgId: string): Promise<DetailDef[]> {
  const rows = await db
    .select()
    .from(s.guestDetail)
    .where(eq(s.guestDetail.orgId, orgId))
    .orderBy(asc(s.guestDetail.sort), asc(s.guestDetail.createdAt));
  return rows.map(toDetail);
}

export async function eventDetailsOf(db: DB, orgId: string, eventId: string): Promise<DetailDef[]> {
  const rows = await db
    .select({ d: s.guestDetail, sort: s.eventDetail.sort })
    .from(s.eventDetail)
    .innerJoin(s.guestDetail, and(eq(s.guestDetail.id, s.eventDetail.detailId), eq(s.guestDetail.orgId, orgId)))
    .where(
      and(
        eq(s.eventDetail.orgId, orgId),
        eq(s.eventDetail.eventId, eventId),
        eq(s.eventDetail.enabled, true),
        isNull(s.guestDetail.archivedAt),
      ),
    )
    .orderBy(asc(s.eventDetail.sort), asc(s.guestDetail.sort));
  return rows.map((r) => toDetail(r.d));
}

export async function reportDetailIds(db: DB, orgId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: s.guestDetail.id })
    .from(s.guestDetail)
    .where(and(eq(s.guestDetail.orgId, orgId), eq(s.guestDetail.showReport, true)));
  return new Set(rows.map((r) => r.id));
}

export const starterKindId = (orgId: string, key: string | null) => `kind_${orgId}_${key}`;

export const starterKindRows = (orgId: string) =>
  starterKinds().map((k) => ({
    id: starterKindId(orgId, k.key),
    orgId,
    key: k.key,
    nameAr: k.nameAr,
    nameEn: k.nameEn,
    sessions: JSON.stringify(k.sessions),
    categories: JSON.stringify(k.categories),
    details: JSON.stringify(k.details),
    sort: k.sort,
  }));

export async function kindsOf(db: DB, orgId: string): Promise<EventKindData[]> {
  const read = () =>
    db.select().from(s.eventKind).where(eq(s.eventKind.orgId, orgId)).orderBy(asc(s.eventKind.sort), asc(s.eventKind.createdAt));
  let rows = await read();
  if (!rows.some((r) => r.key)) {
    await db.insert(s.eventKind).values(starterKindRows(orgId)).onConflictDoNothing();
    rows = await read();
  }
  return rows.map(toKind);
}

export async function settingsOf(db: DB, orgId: string): Promise<OrgSettings> {
  const [r] = await db.select().from(s.orgSettings).where(eq(s.orgSettings.orgId, orgId));
  return toSettings(r);
}

export function toSettings(r: InferSelectModel<typeof s.orgSettings> | undefined): OrgSettings {
  if (!r) return { ...DEFAULT_SETTINGS, setup: readSetup(null) };
  let words = parsedOr(r.statusWords ?? "{}", {}) as StatusWords;
  if (!words || typeof words !== "object") words = {};
  const setup = parsedOr(r.setup ?? "null", null);
  const own = cleanStatusWords(words, STANDARD_STATUS_WORDS, STANDARD_STATUS_WORDS_EN);
  return { statusWords: own.ok ? own.words : words, tentativeOn: r.tentativeOn, setup: readSetup(setup) };
}

export async function eventInOrg(db: DB, orgId: string, eventId: string) {
  const [ev] = await db
    .select()
    .from(s.event)
    .where(and(eq(s.event.id, eventId), eq(s.event.orgId, orgId), isNull(s.event.deletedAt)));
  return ev ?? null;
}
