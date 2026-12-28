import { sql } from "drizzle-orm";
import * as s from "@protocol/db";
import type { DB } from "./context.ts";
import { sha256Hex } from "./secrets.ts";

export async function hit(db: DB, rawKey: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const windowStart = now - (now % windowMs);
  const key = (await sha256Hex(rawKey)).slice(0, 40);
  const [row] = await db
    .insert(s.hitCounter)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: s.hitCounter.key,
      set: {
        count: sql`case when ${s.hitCounter.windowStart} = ${windowStart} then ${s.hitCounter.count} + 1 else 1 end`,
        windowStart,
      },
    })
    .returning({ count: s.hitCounter.count });
  return (row?.count ?? 1) <= limit;
}

const MINUTE = 60_000;
export const tooFast = async (db: DB, rawKey: string, perMinute: number) => !(await hit(db, rawKey, perMinute, MINUTE));

const IPV6_GROUPS = 8;
const GROUPS_IN_ONE_NETWORK = 4;

export function networkOf(address: string | undefined): string {
  if (!address) return "unknown";
  if (!address.includes(":") || address.includes(".")) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const first = head ? head.split(":") : [];
  const last = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : Math.max(0, IPV6_GROUPS - first.length - last.length);
  const groups = [...first, ...Array<string>(gap).fill("0"), ...last];
  return groups
    .slice(0, GROUPS_IN_ONE_NETWORK)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}
