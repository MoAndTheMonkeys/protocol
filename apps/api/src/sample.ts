import type { BatchItem } from "drizzle-orm/batch";
import * as s from "@protocol/db";
import { knownCategoryEn, nameKey, personFromGuest, sampleProject } from "@protocol/domain";
import { type DB } from "./context.ts";
import { newId } from "./ids.ts";
import { starterKindId, starterKindRows } from "./library.ts";

const D1_MAX_BOUND_VALUES = 100;
const GUEST_ROW_BOUND_VALUES = 18;
const PERSON_ROW_BOUND_VALUES = 15;
const GUESTS_PER_STATEMENT = Math.floor(D1_MAX_BOUND_VALUES / GUEST_ROW_BOUND_VALUES);
const PEOPLE_PER_STATEMENT = Math.floor(D1_MAX_BOUND_VALUES / PERSON_ROW_BOUND_VALUES);

export function sampleProjectStatements(db: DB, orgId: string, now: number): { eventId: string; items: BatchItem<"sqlite">[] } {
  const p = sampleProject(new Date(now).toISOString().slice(0, 10));
  const eventId = newId();
  const sessionIds = p.sessions.map(() => newId());
  const typeIds = new Map(p.types.map((t) => [t.key, newId()]));
  const categoryIds = new Map(p.types.map((t) => [t.key, newId()]));
  const items: BatchItem<"sqlite">[] = [
    db.insert(s.eventKind).values(starterKindRows(orgId)).onConflictDoNothing(),
    db.insert(s.orgSettings).values({ orgId, statusWords: "{}", tentativeOn: true, setup: null, updatedAt: now }).onConflictDoNothing(),
    db.insert(s.guestCategory).values(
      p.types.map((t) => ({
        id: categoryIds.get(t.key)!,
        orgId,
        name: t.name,
        nameEn: knownCategoryEn(t.name),
        color: t.color,
        sort: t.sort,
        createdAt: now,
        updatedAt: now,
      })),
    ),
    db.insert(s.event).values({
      id: eventId,
      orgId,
      nameAr: p.event.nameAr,
      nameEn: p.event.nameEn,
      startsOn: p.event.startsOn,
      venue: p.event.venue,
      status: "active",
      kindId: starterKindId(orgId, "wedding"),
      isSample: true,
      createdAt: now,
      updatedAt: now,
    }),
    db
      .insert(s.eventSession)
      .values(p.sessions.map((x, i) => ({ id: sessionIds[i]!, orgId, eventId, name: x.name, startsAt: x.startsAt, sort: x.sort }))),
    db.insert(s.guestType).values(
      p.types.map((t) => ({
        id: typeIds.get(t.key)!,
        orgId,
        eventId,
        categoryId: categoryIds.get(t.key)!,
        name: t.name,
        nameEn: knownCategoryEn(t.name),
        color: t.color,
        sort: t.sort,
        enabled: true,
      })),
    ),
  ];
  const people = p.guests.map((g) => ({
    id: newId(),
    orgId,
    ...personFromGuest({ ...g, phone: null }),
    nameKey: nameKey(g.name),
    version: 1,
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < people.length; i += PEOPLE_PER_STATEMENT)
    items.push(db.insert(s.person).values(people.slice(i, i + PEOPLE_PER_STATEMENT)));
  const rows = p.guests.map((g, i) => ({
    id: newId(),
    orgId,
    eventId,
    personId: people[i]!.id,
    honorific: g.honorific,
    name: g.name,
    nameKey: nameKey(g.name),
    position: g.position,
    entity: g.entity,
    typeId: typeIds.get(g.type)!,
    status: g.status,
    sessionId: g.session === null ? null : sessionIds[g.session]!,
    seats: g.seats,
    stars: g.stars,
    answerVia: g.status === "not_called" ? null : "phone",
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < rows.length; i += GUESTS_PER_STATEMENT)
    items.push(db.insert(s.guest).values(rows.slice(i, i + GUESTS_PER_STATEMENT)));
  return { eventId, items };
}
