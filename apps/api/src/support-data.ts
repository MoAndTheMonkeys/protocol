import { and, desc, eq, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import * as s from "@protocol/db";
import { firstName, parseAllowList, screenshotParts } from "@protocol/domain";
import type { DB } from "./context.ts";
import type { Env } from "./env.ts";

export type SupportMessageOut = {
  id: string;
  sender: "user" | "staff";
  authorName: string | null;
  body: string;
  topic: string | null;
  page: string | null;
  appVersion: string | null;
  hasScreenshot: boolean;
  createdAt: number;
};

export const messageColumns = {
  id: s.supportMessage.id,
  sender: s.supportMessage.sender,
  authorName: s.supportMessage.authorName,
  body: s.supportMessage.body,
  topic: s.supportMessage.topic,
  page: s.supportMessage.page,
  appVersion: s.supportMessage.appVersion,
  hasScreenshot: sql<number>`${s.supportMessage.screenshot} is not null`,
  createdAt: s.supportMessage.createdAt,
};

type MessageSelect = { [K in keyof typeof messageColumns]: K extends "hasScreenshot" ? number : unknown };

export function toMessageOut(r: MessageSelect): SupportMessageOut {
  return {
    id: String(r.id),
    sender: r.sender === "staff" ? "staff" : "user",
    authorName: (r.authorName as string | null) ?? null,
    body: String(r.body ?? ""),
    topic: (r.topic as string | null) ?? null,
    page: (r.page as string | null) ?? null,
    appVersion: (r.appVersion as string | null) ?? null,
    hasScreenshot: Boolean(r.hasScreenshot),
    createdAt: Number(r.createdAt),
  };
}

const MESSAGES_SHOWN = 300;

export async function latestMessages(db: DB, ofThread: SQL | undefined): Promise<{ messages: SupportMessageOut[]; earlier: boolean }> {
  const newestFirst = await db
    .select(messageColumns)
    .from(s.supportMessage)
    .where(ofThread)
    .orderBy(desc(s.supportMessage.createdAt), desc(s.supportMessage.id))
    .limit(MESSAGES_SHOWN + 1);
  return { messages: newestFirst.slice(0, MESSAGES_SHOWN).reverse().map(toMessageOut), earlier: newestFirst.length > MESSAGES_SHOWN };
}

export function timeTheScreenReached(body: unknown): number | null {
  const upTo = (body as { upTo?: unknown } | null)?.upTo;
  return typeof upTo === "number" && Number.isFinite(upTo) && upTo >= 0 ? Math.min(upTo, Date.now()) : null;
}

export const neverEarlierThan = (readAt: AnyColumn, reached: number) => sql<number>`max(coalesce(${readAt}, 0), ${reached})`;

export function screenshotResponse(dataUrl: string | null | undefined): Response | null {
  const parts = dataUrl ? screenshotParts(dataUrl) : null;
  if (!parts) return null;
  const bin = atob(parts.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      "content-type": parts.type,
      "content-disposition": "inline",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

const TEAM_NAMES_TTL_MS = 5 * 60_000;
let teamCache: { key: string; at: number; names: string[] } | null = null;

export async function supportTeamNames(db: DB, env: Env): Promise<string[]> {
  const key = env.SUPPORT_STAFF ?? "";
  if (teamCache && teamCache.key === key && Date.now() - teamCache.at < TEAM_NAMES_TTL_MS) return teamCache.names;
  const list = parseAllowList(key);
  const ids = list.filter((x) => !x.includes("@"));
  const emails = list.filter((x) => x.includes("@"));
  const rows = list.length
    ? await db
        .select({ id: s.user.id, name: s.user.name, email: s.user.email, verified: s.user.emailVerified })
        .from(s.user)
        .where(
          ids.length && emails.length
            ? sql`${inArray(s.user.id, ids)} or (${inArray(sql`lower(${s.user.email})`, emails)} and ${s.user.emailVerified} = 1)`
            : ids.length
              ? inArray(s.user.id, ids)
              : and(inArray(sql`lower(${s.user.email})`, emails), eq(s.user.emailVerified, true)),
        )
    : [];
  const names = [...new Set(rows.map((r) => firstName(r.name)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar"));
  teamCache = { key, at: Date.now(), names };
  return names;
}
