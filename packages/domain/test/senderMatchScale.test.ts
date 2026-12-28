import { describe, expect, it } from "vitest";
import {
  matchRow,
  nameKey,
  normalizePhone,
  planSenderImport,
  readSenderRow,
  type PlanGuest,
  type SenderMapping,
  type SenderReason,
} from "../src/index.ts";

type MatchGuest = Pick<PlanGuest, "id" | "phone" | "nameKey">;

function linearMatcher(
  r: { phone: string; nameKey: string },
  guests: readonly MatchGuest[],
): { guestId: string | null; by: "phone" | "name" | null; reason: SenderReason | null } {
  if (!r.phone && !r.nameKey) return { guestId: null, by: null, reason: "no_phone_or_name" };
  if (r.phone) {
    const byPhone = guests.filter((g) => g.phone && normalizePhone(g.phone) === r.phone);
    if (byPhone.length === 1) return { guestId: byPhone[0]!.id, by: "phone", reason: null };
    if (byPhone.length > 1) {
      const narrowed = r.nameKey ? byPhone.filter((g) => g.nameKey === r.nameKey) : [];
      if (narrowed.length === 1) return { guestId: narrowed[0]!.id, by: "phone", reason: null };
      return { guestId: null, by: null, reason: "ambiguous" };
    }
  }
  if (r.nameKey) {
    const byName = guests.filter((g) => g.nameKey === r.nameKey);
    if (byName.length === 1) return { guestId: byName[0]!.id, by: "name", reason: null };
    if (byName.length > 1) return { guestId: null, by: null, reason: "ambiguous" };
  }
  return { guestId: null, by: null, reason: "no_match" };
}

const mapping: SenderMapping = { Phone: "phone", Name: "name", Response: "answer" };
const sheetRow = (i: number, phone: string, name: string, answer = "Confirmed") =>
  readSenderRow({ Phone: phone, Name: name, Response: answer }, mapping, i);
const planGuest = (id: string, name: string, phone: string | null): PlanGuest => ({
  id,
  name,
  honorific: null,
  nameKey: nameKey(name),
  phone,
  status: "not_called",
  version: 1,
  needsCall: false,
  statusChangedAt: null,
  exportedAt: null,
  firstExportedAt: null,
});

function seededSoEveryRunChecksTheSameSheet(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the answers plan indexes the guests once", () => {
  it("reads each guest's number a bounded number of times for 3,000 rows, not once per row", () => {
    const N = 3000;
    let reads = 0;
    const guests = Array.from({ length: N }, (_, i) => {
      const g = planGuest(`g${i}`, `ضيف قياس ${i + 1}`, null);
      const phone = `05209${String(i + 1).padStart(5, "0")}`;
      Object.defineProperty(g, "phone", {
        get: () => {
          reads++;
          return phone;
        },
        enumerable: true,
      });
      return g;
    });
    const rows = Array.from({ length: N }, (_, i) => sheetRow(i + 1, `05209${String(N - i).padStart(5, "0")}`, ""));
    const plan = planSenderImport(rows, guests);
    expect(plan.filter((p) => p.by === "phone")).toHaveLength(N);
    expect(plan.every((p, i) => p.guestId === `g${N - 1 - i}`)).toBe(true);
    expect(reads, "each guest's number is read about once per plan").toBeLessThanOrEqual(2 * N);
  });

  it("matches exactly as a scan of the whole list does, ambiguous numbers and names included", () => {
    const rand = seededSoEveryRunChecksTheSameSheet(20261208);
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
    const numbers = Array.from({ length: 150 }, (_, i) => `0525${String(100000 + i * 37).slice(-6)}`);
    const names = Array.from({ length: 120 }, (_, i) => `ضيف تجريبي ${i + 1}`);
    const written = (n: string) =>
      pick([
        n,
        `+966${n.slice(1)}`,
        `966${n.slice(1)}`,
        `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`,
        n.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]!),
      ]);
    const guests = Array.from({ length: 400 }, (_, i) => planGuest(`g${i}`, pick(names), rand() < 0.15 ? null : written(pick(numbers))));
    const outside = Array.from({ length: 20 }, (_, i) => `0526${String(200000 + i).slice(-6)}`);
    const rows = Array.from({ length: 900 }, (_, i) => {
      const kind = rand();
      const phone = kind < 0.6 ? written(pick(numbers)) : kind < 0.7 ? pick(outside) : "";
      const name = rand() < 0.7 ? pick(names) : rand() < 0.5 ? `اسم خارج القائمة ${i}` : "";
      return sheetRow(i + 1, phone, name, pick(["Confirmed", "Declined", "", "maybe"]));
    });

    const plan = planSenderImport(rows, guests);
    const seen = new Map<string, number>();
    plan.forEach((p, i) => {
      const want = linearMatcher(rows[i]!, guests);
      expect({ row: p.row, guestId: p.guestId, by: p.by }).toEqual({ row: i + 1, guestId: want.guestId, by: want.by });
      if (!want.guestId) expect({ group: p.group, reason: p.reason }).toEqual({ group: "not_found", reason: want.reason });
      expect(matchRow(rows[i]!, guests)).toEqual(want);
      const r = rows[i]!;
      const samePhone = r.phone ? guests.filter((g) => g.phone && normalizePhone(g.phone) === r.phone).length : 0;
      const outcome = want.guestId
        ? want.by === "phone"
          ? samePhone > 1
            ? "phone_narrowed_by_name"
            : "phone"
          : "name"
        : want.reason === "ambiguous"
          ? samePhone > 1
            ? "ambiguous_phone"
            : "ambiguous_name"
          : want.reason === "no_match"
            ? r.phone
              ? "no_match_phone"
              : "no_match_name"
            : String(want.reason);
      seen.set(outcome, (seen.get(outcome) ?? 0) + 1);
    });
    for (const outcome of [
      "phone",
      "phone_narrowed_by_name",
      "name",
      "ambiguous_phone",
      "ambiguous_name",
      "no_match_phone",
      "no_match_name",
      "no_phone_or_name",
    ]) {
      expect(seen.get(outcome) ?? 0, outcome).toBeGreaterThan(0);
    }
  });
});
