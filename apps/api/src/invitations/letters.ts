import { and, asc, eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { detailsLetter, guestStartTime, invitationLetter, readAutoConfig, type DetailsFacts, type MessageKind } from "@protocol/domain";
import type { DB } from "../context.ts";
import { type Brand, type Letter } from "../mail.ts";
import { type EventFacts } from "./plan.ts";
import type { GuestRow } from "../serialize.ts";

export function detailsMail(brand: Brand, guestName: string, f: DetailsFacts, link: string): Letter {
  const l = detailsLetter(brand.name, guestName, f);
  return {
    subject: l.subject,
    lines: l.lines,
    button: { label: l.buttonLabel, url: link },
    after: l.after,
    footer: { label: l.footerLabel, url: `${link}?stop=1` },
  };
}

export function guestLetter(
  brand: Brand,
  guestName: string,
  ev: EventFacts & { time: string | null },
  link: string,
  kind: MessageKind,
): Letter {
  const l = invitationLetter(brand.name, guestName, ev, kind);
  return {
    subject: l.subject,
    lines: l.lines,
    button: { label: l.buttonLabel, url: link },
    after: l.after,
    footer: { label: l.footerLabel, url: `${link}?stop=1` },
  };
}

export const sessionsOf = (db: DB, orgId: string, eventId: string) =>
  db
    .select({ id: s.eventSession.id, name: s.eventSession.name, startsAt: s.eventSession.startsAt })
    .from(s.eventSession)
    .where(and(eq(s.eventSession.eventId, eventId), eq(s.eventSession.orgId, orgId)))
    .orderBy(asc(s.eventSession.sort));

export async function detailsFactsOf(
  db: DB,
  orgId: string,
  ev: { id: string; nameAr: string; startsOn: string | null; venue: string | null },
  g: GuestRow,
): Promise<DetailsFacts> {
  const [sessions, [rule]] = await Promise.all([
    sessionsOf(db, orgId, ev.id),
    db
      .select({ config: s.autoRule.config })
      .from(s.autoRule)
      .where(and(eq(s.autoRule.orgId, orgId), eq(s.autoRule.eventId, ev.id))),
  ]);
  const mine = sessions.find((x) => x.id === g.sessionId);
  return {
    nameAr: ev.nameAr,
    startsOn: ev.startsOn,
    time: guestStartTime(sessions, g.sessionId),
    venue: ev.venue,
    mapUrl: rule ? readAutoConfig(rule.config).details.mapUrl : null,
    seats: g.seats,
    session: sessions.length > 1 ? (mine?.name ?? null) : null,
  };
}
