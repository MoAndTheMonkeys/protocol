import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import { checkPlatformTemplate, DAY_MS, isPlatformProvider, type TemplateInfo } from "@protocol/domain";
import type { DB } from "../context.ts";

type Ref = SQL | AnyColumn | string | number | null;

export function laterWhatsApp(o: { id: Ref; orgId: Ref; eventId: Ref; guestId: Ref; createdAt: Ref }, except?: string): SQL {
  return sql`exists (select 1 from message l where l.event_id = ${o.eventId} and l.guest_id = ${o.guestId} and +l.org_id = ${o.orgId}
    and +l.direction = 'out' and l.channel = 'whatsapp' and l.id != ${o.id}${except ? sql` and l.id != ${except}` : sql``}
    and (l.state in ('queued', 'sending') or l.sent_at > ${o.createdAt}
      or (l.created_at > ${o.createdAt} and not (l.state = 'failed' and l.sent_at is null))))`;
}

export function autoOnDay(orgId: string, day: number, eventId?: string | null, except?: string): SQL {
  return sql`(select count(*) from message x where x.org_id = ${orgId}${eventId ? sql` and x.event_id = ${eventId}` : sql``}
    and x.auto_rule is not null and x.created_at >= ${day} and x.created_at < ${day + DAY_MS}${except ? sql` and x.id != ${except}` : sql``})`;
}

export const eventPausedSql = (orgId: Ref, eventId: Ref) =>
  sql`exists (select 1 from auto_rule a where a.org_id = ${orgId} and a.event_id = ${eventId} and a.paused = 1)`;
export const consentSql = (orgId: Ref, eventId: Ref) =>
  sql`exists (select 1 from consent k where k.org_id = ${orgId} and k.event_id = ${eventId})`;

export const platformFlag = sql<number>`(case when substr(coalesce(${s.message.provider}, ''), 1, 9) = 'platform:' then 1 else 0 end)`;

function platformTemplateOk(template: string | null): boolean {
  try {
    return Boolean(template) && checkPlatformTemplate(JSON.parse(template!) as TemplateInfo).ok;
  } catch {
    return false;
  }
}
export const templateUsable = (provider: string | null, template: string | null) =>
  Boolean(template) && (!isPlatformProvider(provider) || platformTemplateOk(template));

export async function platformStops(db: DB, keys: readonly string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await db
    .select({ key: s.platformStop.key })
    .from(s.platformStop)
    .where(sql`${s.platformStop.key} in (select value from json_each(${JSON.stringify([...new Set(keys)])}))`);
  return new Set(rows.map((r) => r.key));
}
