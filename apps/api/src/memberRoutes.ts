import type { Hono } from "hono";
import { eq } from "drizzle-orm";
import * as s from "@protocol/db";
import { cleanBranding } from "@protocol/domain";
import { allow, eventInReach, type AppEnv } from "./context.ts";
import { events } from "./routes/events.ts";
import { guests } from "./routes/guests.ts";
import { imports } from "./routes/imports.ts";
import { members } from "./routes/members.ts";
import { assistant } from "./routes/assistant.ts";
import { support } from "./routes/support.ts";
import { library } from "./routes/library.ts";
import { invitations } from "./routes/invitations.ts";
import { people } from "./routes/people.ts";
import { smartImport } from "./routes/smartImport.ts";
import { sender } from "./routes/sender.ts";
import { auto } from "./routes/auto.ts";
import { seating } from "./routes/seating.ts";
import { photos } from "./routes/photos.ts";
import { cards } from "./routes/cards.ts";
import { overview } from "./routes/overview.ts";

export function mountMemberRoutes(member: Hono<AppEnv>): Hono<AppEnv> {
  member.use("/events/:eventId", eventInReach("eventId"));
  member.use("/events/:eventId/*", eventInReach("eventId"));

  member.put("/branding", allow("branding.edit"), async (c) => {
    const body = await c.req.json().catch(() => null);
    const [stored] = await c.var.db.select({ logo: s.branding.logo }).from(s.branding).where(eq(s.branding.orgId, c.var.orgId));
    const res = cleanBranding(body, { storedLogo: stored?.logo ?? null });
    if (!res.ok) return c.json({ error: res.error }, 400);
    const { logo, ...b } = res.branding;
    const newLogo = res.logoKept ? {} : { logo };
    const assistantEnabled = Boolean((body as { assistantEnabled?: unknown })?.assistantEnabled);
    const ai = (body as { importAiEnabled?: unknown })?.importAiEnabled;
    const importAi = typeof ai === "boolean" ? { importAiEnabled: ai } : {};
    const t = Date.now();
    const [row] = await c.var.db
      .insert(s.branding)
      .values({ orgId: c.var.orgId, ...b, logo: res.logoKept ? null : logo, assistantEnabled, ...importAi, updatedAt: t })
      .onConflictDoUpdate({ target: s.branding.orgId, set: { ...b, ...newLogo, assistantEnabled, ...importAi, updatedAt: t } })
      .returning({ logo: s.branding.logo, importAiEnabled: s.branding.importAiEnabled });
    return c.json({ branding: { ...b, logo: row?.logo ?? null, assistantEnabled, importAiEnabled: Boolean(row?.importAiEnabled) } });
  });

  member.route("/events", events);
  member.route("/", guests);
  member.route("/", imports);
  member.route("/", members);
  member.route("/assistant", assistant);
  member.route("/support", support);
  member.route("/", library);
  member.route("/", invitations);
  member.route("/", people);
  member.route("/", smartImport);
  member.route("/", sender);
  member.route("/", auto);
  member.route("/", seating);
  member.route("/", photos);
  member.route("/", cards);
  member.route("/", overview);
  return member;
}
