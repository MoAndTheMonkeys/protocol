import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import * as s from "@protocol/db";
import {
  isSenderTarget,
  isStatus,
  OUTSIDE_CHANNEL,
  planSenderImport,
  readAnswerWords,
  readSenderRow,
  standingStatusChange,
  UNDO_OF_A_RETURNED_SHEET,
  type PlanGuest,
  type SenderMapping,
  type Status,
} from "@protocol/domain";
import { type DB } from "../../context.ts";
import { chunks } from "../../invitations/plan.ts";
import { settingsOf } from "../../library.ts";
import { derivedToken } from "../../secrets.ts";
import { jsonBody } from "../routeHelpers.ts";

export const MAX_SHEET_ROWS = 3000;
const MAX_CELL = 500;

type Cells = Record<string, unknown>;

function readSheet(body: { rows?: unknown; mapping?: unknown } | null): { rows: Cells[]; mapping: SenderMapping } | { error: string } {
  if (!body || !Array.isArray(body.rows)) return { error: "rows_required" };
  if (body.rows.length > MAX_SHEET_ROWS) return { error: "too_many_rows" };
  if (!body.mapping || typeof body.mapping !== "object" || Array.isArray(body.mapping)) return { error: "mapping_required" };
  const mapping: SenderMapping = {};
  for (const [h, v] of Object.entries(body.mapping as Record<string, unknown>)) {
    if (h.length > 200 || !isSenderTarget(v)) return { error: "mapping_invalid" };
    mapping[h] = v;
  }
  if (!Object.values(mapping).includes("answer") && !Object.values(mapping).includes("delivery"))
    return { error: "answer_column_required" };
  if (!Object.values(mapping).includes("phone") && !Object.values(mapping).includes("name")) return { error: "match_column_required" };
  const cols = Object.keys(mapping).filter((h) => mapping[h] !== "ignore");
  const rows: Cells[] = [];
  for (const r of body.rows) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return { error: "rows_invalid" };
    const out: Cells = {};
    for (const h of cols) {
      const v = (r as Cells)[h];
      out[h] = typeof v === "number" ? v : typeof v === "string" ? v.slice(0, MAX_CELL) : "";
    }
    rows.push(out);
  }
  return { rows, mapping };
}

type GuestFacts = PlanGuest & { answerVia: string | null; needsCallAt: number | null };

const latestStatusChange = sql`(select h.rowid from activity h
  where h.event_id = "guest"."event_id" and h.action = 'update' and h.field = 'status' and h.guest_id = "guest"."id"
    and h.org_id = "guest"."org_id"
  order by h.at desc, h.rowid desc limit 1)`;

type StatusChange = { changedAt: number | null; changedBy: string | null; changedVia: string | null };
const NEVER_SET: StatusChange = { changedAt: null, changedBy: null, changedVia: null };

async function statusChangesStandingAfterAnUndo(
  db: DB,
  orgId: string,
  eventId: string,
  guestIds: readonly string[],
): Promise<Map<string, StatusChange>> {
  const linesOf = new Map<string, { at: number; by: string | null; via: string | null }[]>(guestIds.map((id) => [id, []]));
  for (const part of chunks(guestIds)) {
    const lines = await db
      .select({ guestId: s.activity.guestId, at: s.activity.at, by: s.activity.userName, via: s.activity.via })
      .from(s.activity)
      .where(
        and(
          eq(s.activity.eventId, eventId),
          eq(s.activity.action, "update"),
          eq(s.activity.field, "status"),
          inArray(s.activity.guestId, part),
          eq(s.activity.orgId, orgId),
        ),
      )
      .orderBy(s.activity.at, sql`${s.activity}.rowid`);
    for (const { guestId, ...line } of lines) linesOf.get(guestId ?? "")?.push(line);
  }
  return new Map(
    [...linesOf].map(([id, lines]) => {
      const standing = standingStatusChange(lines);
      return [id, standing ? { changedAt: standing.at, changedBy: standing.by, changedVia: standing.via } : NEVER_SET];
    }),
  );
}

export async function planGuests(db: DB, orgId: string, eventId: string): Promise<GuestFacts[]> {
  const [guests, exports] = await Promise.all([
    db
      .select({
        id: s.guest.id,
        name: s.guest.name,
        honorific: s.guest.honorific,
        nameKey: s.guest.nameKey,
        phone: s.guest.phone,
        status: s.guest.status,
        version: s.guest.version,
        needsCallAt: s.guest.needsCallAt,
        answerVia: s.guest.answerVia,
        changedAt: s.activity.at,
        changedBy: s.activity.userName,
        changedVia: s.activity.via,
      })
      .from(s.guest)
      .leftJoin(s.activity, sql`${s.activity}.rowid = ${latestStatusChange}`)
      .where(and(eq(s.guest.orgId, orgId), eq(s.guest.eventId, eventId), isNull(s.guest.deletedAt))),
    db
      .select({
        guestId: s.message.guestId,
        first: sql<number>`min(${s.message.createdAt})`,
        last: sql<number>`max(${s.message.createdAt})`,
      })
      .from(s.message)
      .where(
        and(
          eq(s.message.orgId, orgId),
          eq(s.message.eventId, eventId),
          eq(s.message.direction, "out"),
          eq(s.message.channel, OUTSIDE_CHANNEL),
        ),
      )
      .groupBy(s.message.guestId),
  ]);
  const exported = new Map(exports.map((x) => [x.guestId, { first: Number(x.first), last: Number(x.last) }]));
  const beforeTheUndo = await statusChangesStandingAfterAnUndo(
    db,
    orgId,
    eventId,
    guests.filter((g) => g.changedVia === UNDO_OF_A_RETURNED_SHEET).map((g) => g.id),
  );
  return guests
    .map((g) => (beforeTheUndo.has(g.id) ? { ...g, ...beforeTheUndo.get(g.id) } : g))
    .map((g) => ({
      id: g.id,
      name: g.name,
      honorific: g.honorific,
      nameKey: g.nameKey,
      phone: g.phone,
      status: (isStatus(g.status) ? g.status : "not_called") as Status,
      version: g.version,
      needsCall: g.needsCallAt !== null,
      needsCallAt: g.needsCallAt,
      answerVia: g.answerVia,
      statusChangedAt: g.changedAt ?? null,
      statusChangedBy: g.changedBy ?? null,
      statusChangedVia: g.changedVia ?? null,
      exportedAt: exported.get(g.id)?.last ?? null,
      firstExportedAt: exported.get(g.id)?.first ?? null,
    }));
}

export async function planFor(db: DB, orgId: string, eventId: string, sheet: { rows: Cells[]; mapping: SenderMapping }) {
  const [settings, [own], guests] = await Promise.all([
    settingsOf(db, orgId),
    db.select({ words: s.orgSettings.answerWords }).from(s.orgSettings).where(eq(s.orgSettings.orgId, orgId)),
    planGuests(db, orgId, eventId),
  ]);
  const words = readAnswerWords(own?.words ?? null);
  const read = sheet.rows.map((r, i) => readSenderRow(r, sheet.mapping, i + 1, { words, statusWords: settings.statusWords }));
  return { plan: planSenderImport(read, guests), guests };
}

export async function sheetRequest(c: { req: { json: <T>() => Promise<T> } }) {
  const body = await jsonBody(c);
  return { body, sheet: readSheet(body) };
}

export function previewToken(
  secret: string,
  scope: string[],
  sheet: { rows: Cells[]; mapping: SenderMapping },
  { plan, guests }: Awaited<ReturnType<typeof planFor>>,
) {
  const flagged = new Set(guests.filter((g) => g.needsCall).map((g) => g.id));
  const actions = plan.map((p) => [p.row, p.guestId, p.group, p.reason, p.from, p.to, p.flag && !flagged.has(p.guestId ?? "")]);
  return derivedToken(secret, JSON.stringify(["sender-preview", scope, sheet, actions]));
}
