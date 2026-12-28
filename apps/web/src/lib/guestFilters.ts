import {
  inviteStage,
  rankOf,
  RANK_CLASSES,
  STATUSES,
  type EventDetail,
  type Guest,
  type MessageView,
  type Status,
  type Tally,
} from "@protocol/domain";
import { detailLabel } from "../details.tsx";
import { t } from "../strings.ts";
import { aboveAllotment, guestSearch } from "./guestList.ts";

export type Filters = { q: string; status: Status | "all"; type: string; above: boolean; picked: Record<string, string> };
export const NO_FILTERS: Filters = { q: "", status: "all", type: "all", above: false, picked: {} };
export const NO_TYPE = "none";

type Option = { value: string; label: string; word?: string };
export type FilterField = { key: string; label: string; all: string; options: Option[]; holds: (g: Guest, value: string) => boolean };
type EventLists = Pick<EventDetail, "sessions" | "details">;

const STAGES = ["none", "waiting", "answered", "failed", "needsCall"];

export function filterFields(event: EventLists, latest: ReadonlyMap<string, MessageView> | null): FilterField[] {
  const session: FilterField = {
    key: "session",
    label: t.session,
    all: t.allSessions,
    options: [...event.sessions.map((s) => ({ value: s.id, label: s.name })), { value: "none", label: t.noSession }],
    holds: (g, value) => (value === "none" ? !g.sessionId : g.sessionId === value),
  };
  const rank: FilterField = {
    key: "rank",
    label: t.honorific,
    all: t.allRanks,
    options: RANK_CLASSES.map((r) => ({ value: r, label: t.rank[r] })),
    holds: (g, value) => rankOf(g.honorific, g.position) === value,
  };
  const stars: FilterField = {
    key: "stars",
    label: t.stars,
    all: t.allStars,
    options: [5, 4, 3, 2, 1].map((n) => ({
      value: String(n),
      label: `${"★".repeat(n)} ${n < 5 ? t.starsAtLeast(n) : ""}`,
      word: t.starsAtLeast(n),
    })),
    holds: (g, value) => g.stars >= Number(value),
  };
  const details = event.details
    .filter((d) => d.show.filter)
    .map((d): FilterField => {
      const label = detailLabel(d);
      const option = (value: string, says: string) => ({ value, label: says, word: t.detailIs(label, says) });
      const values =
        d.kind === "choice"
          ? d.choices.map((c) => option(`=${c}`, c))
          : d.kind === "yesno"
            ? [option("yes", t.yes), option("no", t.no)]
            : [option("has", t.hasValue)];
      return {
        key: `detail:${d.id}`,
        label,
        all: t.detailFilterAll(label),
        options: [...values, option("none", t.noValue)],
        holds: (g, value) => {
          const v = g.details[d.id];
          if (value === "none") return v === undefined;
          if (value === "has") return v !== undefined;
          return d.kind === "yesno" ? v === (value === "yes") : `=${v}` === value;
        },
      };
    });
  const stage: FilterField = {
    key: "stage",
    label: t.inviteFilter,
    all: t.inviteFilterAll,
    options: STAGES.map((k) => ({ value: k, label: t.stageName[k] ?? k })),
    holds: (g, value) => (value === "needsCall" ? Boolean(g.needsCall) : inviteStage(latest?.get(g.id), g.status) === value),
  };
  return [...(event.sessions.length ? [session] : []), rank, stars, ...details, ...(latest ? [stage] : [])];
}

export function pickedWords(fields: readonly FilterField[], picked: Filters["picked"]): { key: string; word: string }[] {
  return fields.flatMap(({ key, options }) => {
    const option = options.find((o) => o.value === picked[key]);
    return option ? [{ key, word: option.word ?? option.label }] : [];
  });
}

export type Sifted = { shown: Guest[]; byStatus: Record<Status, Tally>; byType: Map<string, number>; ofAnyType: number };

export function siftGuests(
  guests: readonly Guest[],
  filters: Filters,
  fields: readonly FilterField[],
  event: Pick<EventDetail, "types" | "details">,
): Sifted {
  const found = guestSearch(filters.q);
  const picked = fields.filter((f) => filters.picked[f.key]);
  const texts = event.details.filter((d) => d.kind === "text" || d.kind === "choice");
  const known = new Set(event.types.map((x) => x.id));
  const out: Sifted = {
    shown: [],
    byStatus: Object.fromEntries(STATUSES.map((s) => [s, { guests: 0, seats: 0 }])) as Sifted["byStatus"],
    byType: new Map(),
    ofAnyType: 0,
  };
  for (const g of guests) {
    if (filters.above && aboveAllotment(g) === null) continue;
    if (!picked.every((f) => f.holds(g, filters.picked[f.key]!))) continue;
    const words = texts.map((d) => g.details[d.id]).filter((v) => typeof v === "string");
    if (!found(g, words)) continue;
    const type = g.typeId && known.has(g.typeId) ? g.typeId : NO_TYPE;
    const ofStatus = filters.status === "all" || g.status === filters.status;
    const ofType = filters.type === "all" || filters.type === type;
    if (ofType) {
      out.byStatus[g.status].guests++;
      out.byStatus[g.status].seats += g.seats;
    }
    if (ofStatus) {
      out.byType.set(type, (out.byType.get(type) ?? 0) + 1);
      out.ofAnyType++;
    }
    if (ofStatus && ofType) out.shown.push(g);
  }
  return out;
}
