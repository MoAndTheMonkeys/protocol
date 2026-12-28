import { sql } from "drizzle-orm";
import * as s from "@protocol/db";

export const newCallMark = (now: number) => sql<number>`max(${now}, coalesce(${s.guest.needsCallAt}, 0) + 1, ${s.guest.updatedAt} + 1)`;

export const clearCallMark = (now: number) => ({ needsCallAt: null, updatedAt: sql`max(${now}, ${s.guest.needsCallAt})` });
