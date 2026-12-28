import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  ORG_WIDE_ACTIONS,
  PLATFORM_ACTIONS,
  PLATFORM_ROLES,
  ROLES,
  assignmentsToSave,
  assignsCreator,
  can,
  canBeNarrowed,
  canPlatform,
  canWithin,
  cleanEventLimit,
  eventScopeOf,
  reaches,
  type Action,
  type EventScope,
  type Role,
} from "../../src/index.ts";
import { RUNS } from "./gen.ts";

const USERS = ["u1", "u2"] as const;
const ORGS = ["o1", "o2"] as const;
const EVENT_NOS = [1, 2] as const;
type User = (typeof USERS)[number];
type Org = (typeof ORGS)[number];
type EventId = `${Org}:${number}`;
type EventState = "unmade" | "live" | "deleted" | "purged";
type MaybeRole = Role | "none";

const EVENTS: EventId[] = ORGS.flatMap((o) => EVENT_NOS.map((n): EventId => `${o}:${n}`));
const orgOf = (e: EventId) => e.split(":")[0] as Org;
const eventsOf = (o: Org) => EVENTS.filter((e) => orgOf(e) === o);

const ACTS = [
  "guest.read",
  "guest.update",
  "people.edit",
  "event.create",
  "member.manage",
  "seating.place",
  "arrival.mark",
  "report.read",
] as const satisfies readonly Action[];
type Act = (typeof ACTS)[number];
const MODEL_GRANTS: Record<Role, readonly Act[]> = {
  admin: ACTS,
  manager: ACTS.filter((a) => a !== "member.manage"),
  coordinator: ["guest.read", "guest.update", "arrival.mark", "report.read"],
  door: ["arrival.mark"],
  client: ["report.read"],
};
const MODEL_ORG_WIDE: readonly Act[] = ["people.edit"];
const MODEL_NARROWABLE: readonly Role[] = ["manager", "coordinator", "door", "client"];
const MODEL_PLATFORM_GRANTS = {
  owner: ["console.open", "org.list", "org.create", "support.inbox", "support.reply", "whatsapp.platform"],
  support: ["console.open", "support.inbox", "support.reply"],
} as const;

type Invitation = { role: Role; limit: boolean; events: ReadonlySet<EventId> } | null;
type PerMember<T> = Record<User, Record<Org, T>>;
type Model = {
  role: PerMember<MaybeRole>;
  limited: PerMember<boolean>;
  assigned: PerMember<ReadonlySet<EventId>>;
  granted: PerMember<ReadonlySet<EventId>>;
  invitation: PerMember<Invitation>;
  evState: Record<EventId, EventState>;
  active: Record<User, Org | "none">;
};

const perMember = <T>(value: () => T): PerMember<T> =>
  Object.fromEntries(USERS.map((u) => [u, Object.fromEntries(ORGS.map((o) => [o, value()]))])) as PerMember<T>;
const set = <T>(m: PerMember<T>, u: User, o: Org, v: T): PerMember<T> => ({ ...m, [u]: { ...m[u], [o]: v } });

const Init = (): Model => ({
  role: perMember<MaybeRole>(() => "none"),
  limited: perMember(() => false),
  assigned: perMember<ReadonlySet<EventId>>(() => new Set()),
  granted: perMember<ReadonlySet<EventId>>(() => new Set()),
  invitation: perMember<Invitation>(() => null),
  evState: Object.fromEntries(EVENTS.map((e) => [e, "unmade"])) as Record<EventId, EventState>,
  active: Object.fromEntries(USERS.map((u) => [u, "none"])) as Record<User, Org | "none">,
});

const Member = (m: Model, u: User, o: Org) => m.role[u][o] !== "none";
const MemberOrgs = (m: Model, u: User) => ORGS.filter((o) => Member(m, u, o));
const SessionOrgs = (m: Model, u: User): Org[] => {
  const active = m.active[u];
  return active !== "none" && Member(m, u, active) ? [active] : MemberOrgs(m, u);
};
const Narrowed = (m: Model, u: User, o: Org) => {
  const r = m.role[u][o];
  return r !== "none" && MODEL_NARROWABLE.includes(r) && m.limited[u][o];
};
const Reaches = (m: Model, u: User, o: Org, e: EventId) => !Narrowed(m, u, o) || m.assigned[u][o].has(e);
const CanWithin = (m: Model, u: User, o: Org, a: Act) => {
  const r = m.role[u][o];
  return r !== "none" && MODEL_GRANTS[r].includes(a) && (!Narrowed(m, u, o) || !MODEL_ORG_WIDE.includes(a));
};
const inState = (m: Model, o: Org, states: readonly EventState[]) => new Set(eventsOf(o).filter((e) => states.includes(m.evState[e]!)));
const Existing = (m: Model, o: Org) => inState(m, o, ["live", "deleted"]);
const Deleted = (m: Model, o: Org) => inState(m, o, ["deleted"]);
const Live = (m: Model, o: Org) => inState(m, o, ["live"]);

const CodeAllows = (m: Model, u: User, e: EventId, a: Act) =>
  SessionOrgs(m, u).some((o) => orgOf(e) === o && m.evState[e] === "live" && Reaches(m, u, o, e) && CanWithin(m, u, o, a));

const Intended = (m: Model, u: User, e: EventId, a: Act) => {
  const o = orgOf(e);
  const r = m.role[u][o];
  if (r === "none" || m.evState[e] !== "live" || !MODEL_GRANTS[r].includes(a)) return false;
  return !Narrowed(m, u, o) || (m.granted[u][o].has(e) && !MODEL_ORG_WIDE.includes(a));
};

const Forget = (m: Model, u: User, o: Org): Model => ({
  ...m,
  limited: set(m.limited, u, o, false),
  assigned: set(m.assigned, u, o, new Set()),
  granted: set(m.granted, u, o, new Set()),
});
const intersect = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) => new Set([...a].filter((x) => b.has(x)));
const union = <T>(a: Iterable<T>, b: Iterable<T>) => new Set([...a, ...b]);
const subset = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) => [...a].every((x) => b.has(x));

const InviteMember = (m: Model, u: User, o: Org, r: Role, limit: boolean, S: ReadonlySet<EventId>): Model | null => {
  if (Member(m, u, o)) return null;
  if (limit && !(MODEL_NARROWABLE.includes(r) && subset(S, Live(m, o)))) return null;
  if (!limit && S.size) return null;
  return { ...m, invitation: set(m.invitation, u, o, { role: r, limit, events: S }) };
};
const AcceptInvitation = (m: Model, u: User, o: Org): Model | null => {
  const inv = m.invitation[u][o];
  if (!inv || Member(m, u, o)) return null;
  const joined = { ...m, role: set(m.role, u, o, inv.role), invitation: set(m.invitation, u, o, null) };
  if (!inv.limit) return Forget(joined, u, o);
  return {
    ...joined,
    limited: set(m.limited, u, o, true),
    assigned: set(m.assigned, u, o, intersect(inv.events, Existing(m, o))),
    granted: set(m.granted, u, o, inv.events),
  };
};
const ChangeRole = (m: Model, u: User, o: Org, r: Role): Model | null => (Member(m, u, o) ? { ...m, role: set(m.role, u, o, r) } : null);
const ClearLimitAfterRoleChange = (m: Model, u: User, o: Org): Model | null => {
  const r = m.role[u][o];
  if ((r !== "none" && MODEL_NARROWABLE.includes(r)) || !(m.limited[u][o] || m.assigned[u][o].size)) return null;
  return Forget(m, u, o);
};
const RemoveMember = (m: Model, u: User, o: Org): Model | null => (Member(m, u, o) ? { ...m, role: set(m.role, u, o, "none") } : null);
const NarrowToEvents = (m: Model, u: User, o: Org, S: ReadonlySet<EventId>): Model | null => {
  const r = m.role[u][o];
  if (r === "none" || !MODEL_NARROWABLE.includes(r) || !subset(S, Live(m, o))) return null;
  return {
    ...m,
    limited: set(m.limited, u, o, true),
    assigned: set(m.assigned, u, o, union(S, intersect(m.assigned[u][o], Deleted(m, o)))),
    granted: set(m.granted, u, o, union(S, intersect(m.granted[u][o], Deleted(m, o)))),
  };
};
const WidenToAllEvents = (m: Model, u: User, o: Org): Model | null => (Member(m, u, o) ? Forget(m, u, o) : null);
const CreateEvent = (m: Model, u: User, e: EventId): Model | null => {
  if (m.evState[e] !== "unmade") return null;
  const o = SessionOrgs(m, u).find((x) => orgOf(e) === x && CanWithin(m, u, x, "event.create"));
  if (!o) return null;
  const made = { ...m, evState: { ...m.evState, [e]: "live" as const } };
  if (!Narrowed(m, u, o)) return made;
  return {
    ...made,
    assigned: set(m.assigned, u, o, union(m.assigned[u][o], [e])),
    granted: set(m.granted, u, o, union(m.granted[u][o], [e])),
  };
};
const moveEvent = (m: Model, e: EventId, from: EventState, to: EventState): Model | null =>
  m.evState[e] === from ? { ...m, evState: { ...m.evState, [e]: to } } : null;
const DeleteEvent = (m: Model, e: EventId) => moveEvent(m, e, "live", "deleted");
const RestoreEvent = (m: Model, e: EventId) => moveEvent(m, e, "deleted", "live");
const PurgeEvent = (m: Model, e: EventId): Model | null => {
  const purged = moveEvent(m, e, "deleted", "purged");
  if (!purged) return null;
  const assigned = perMember<ReadonlySet<EventId>>(() => new Set());
  for (const u of USERS) for (const o of ORGS) assigned[u][o] = new Set([...m.assigned[u][o]].filter((x) => x !== e));
  return { ...purged, assigned };
};
const SwitchOrganisation = (m: Model, u: User, o: Org): Model => ({ ...m, active: { ...m.active, [u]: o } });

type Stored = {
  members: Map<string, Role>;
  limitRows: Set<string>;
  memberEvents: Set<string>;
  invitations: Map<string, { role: Role; eventIds: string[] | null }>;
  events: Map<EventId, { deleted: boolean }>;
  active: Map<User, Org>;
  usedIds: Set<EventId>;
};
const key = (u: User, o: Org) => `${u}|${o}`;
const rowKey = (u: User, o: Org, e: string) => `${u}|${o}|${e}`;
const emptyStore = (): Stored => ({
  members: new Map(),
  limitRows: new Set(),
  memberEvents: new Set(),
  invitations: new Map(),
  events: new Map(),
  active: new Map(),
  usedIds: new Set(),
});
const cloneStore = (s: Stored): Stored => ({
  members: new Map(s.members),
  limitRows: new Set(s.limitRows),
  memberEvents: new Set(s.memberEvents),
  invitations: new Map(s.invitations),
  events: new Map(s.events),
  active: new Map(s.active),
  usedIds: new Set(s.usedIds),
});
const assignedRows = (s: Stored, u: User, o: Org) => EVENTS.filter((e) => orgOf(e) === o && s.memberEvents.has(rowKey(u, o, e))).sort();
const liveIn = (s: Stored, o: Org) => EVENTS.filter((e) => orgOf(e) === o && s.events.get(e)?.deleted === false);
const clearLimitItems = (s: Stored, u: User, o: Org) => {
  for (const e of EVENTS) s.memberEvents.delete(rowKey(u, o, e));
  s.limitRows.delete(key(u, o));
};

const scopeFrom = (s: Stored, u: User, o: Org, role: Role): EventScope =>
  eventScopeOf(role, s.limitRows.has(key(u, o)) ? { narrowed: true, eventIds: assignedRows(s, u, o) } : null);
const membershipCandidates = (s: Stored, u: User): Org[] => {
  const rows = ORGS.filter((o) => s.members.has(key(u, o)));
  const active = s.active.get(u);
  return active && rows.includes(active) ? [active] : rows;
};
const serverAllows = (s: Stored, u: User, e: EventId, a: Act) =>
  membershipCandidates(s, u).some((o) => {
    const role = s.members.get(key(u, o))!;
    const scope = scopeFrom(s, u, o, role);
    return orgOf(e) === o && s.events.get(e)?.deleted === false && reaches(scope, e) && canWithin(role, scope, a);
  });

type Step =
  | { kind: "InviteMember"; u: User; o: Org; r: Role; limit: boolean; S: EventId[] }
  | { kind: "AcceptInvitation"; u: User; o: Org }
  | { kind: "ChangeRole"; u: User; o: Org; r: Role }
  | { kind: "ClearLimitAfterRoleChange"; u: User; o: Org }
  | { kind: "RemoveMember"; u: User; o: Org }
  | { kind: "NarrowToEvents"; u: User; o: Org; S: EventId[] }
  | { kind: "WidenToAllEvents"; u: User; o: Org }
  | { kind: "CreateEvent"; u: User; e: EventId }
  | { kind: "DeleteEvent" | "RestoreEvent" | "PurgeEvent"; e: EventId }
  | { kind: "SwitchOrganisation"; u: User; o: Org };

const toModel = (m: Model, st: Step): Model | null => {
  switch (st.kind) {
    case "InviteMember":
      return InviteMember(m, st.u, st.o, st.r, st.limit, new Set(st.S));
    case "AcceptInvitation":
      return AcceptInvitation(m, st.u, st.o);
    case "ChangeRole":
      return ChangeRole(m, st.u, st.o, st.r);
    case "ClearLimitAfterRoleChange":
      return ClearLimitAfterRoleChange(m, st.u, st.o);
    case "RemoveMember":
      return RemoveMember(m, st.u, st.o);
    case "NarrowToEvents":
      return NarrowToEvents(m, st.u, st.o, new Set(st.S));
    case "WidenToAllEvents":
      return WidenToAllEvents(m, st.u, st.o);
    case "CreateEvent":
      return CreateEvent(m, st.u, st.e);
    case "DeleteEvent":
      return DeleteEvent(m, st.e);
    case "RestoreEvent":
      return RestoreEvent(m, st.e);
    case "PurgeEvent":
      return PurgeEvent(m, st.e);
    case "SwitchOrganisation":
      return SwitchOrganisation(m, st.u, st.o);
  }
};

const toCode = (before: Stored, st: Step): Stored | null => {
  const s = cloneStore(before);
  switch (st.kind) {
    case "InviteMember": {
      if (s.members.has(key(st.u, st.o))) return null;
      const limit = cleanEventLimit(st.limit ? st.S : undefined, st.r);
      if (!limit.ok) return null;
      if (!limit.limit.all && !limit.limit.eventIds.every((e) => liveIn(s, st.o).includes(e as EventId))) return null;
      s.invitations.set(key(st.u, st.o), { role: st.r, eventIds: limit.limit.all ? null : limit.limit.eventIds });
      return s;
    }
    case "AcceptInvitation": {
      const inv = s.invitations.get(key(st.u, st.o));
      if (!inv || s.members.has(key(st.u, st.o))) return null;
      s.invitations.delete(key(st.u, st.o));
      if (inv.eventIds === null || !canBeNarrowed(inv.role)) clearLimitItems(s, st.u, st.o);
      else {
        for (const e of EVENTS) s.memberEvents.delete(rowKey(st.u, st.o, e));
        s.limitRows.add(key(st.u, st.o));
        for (const e of inv.eventIds) if (s.events.has(e as EventId)) s.memberEvents.add(rowKey(st.u, st.o, e));
      }
      s.members.set(key(st.u, st.o), inv.role);
      return s;
    }
    case "ChangeRole":
      if (!s.members.has(key(st.u, st.o))) return null;
      s.members.set(key(st.u, st.o), st.r);
      return s;
    case "ClearLimitAfterRoleChange": {
      const role = s.members.get(key(st.u, st.o));
      if (role && canBeNarrowed(role)) return null;
      if (!s.limitRows.has(key(st.u, st.o)) && !assignedRows(s, st.u, st.o).length) return null;
      clearLimitItems(s, st.u, st.o);
      return s;
    }
    case "RemoveMember":
      if (!s.members.delete(key(st.u, st.o))) return null;
      return s;
    case "NarrowToEvents": {
      const role = s.members.get(key(st.u, st.o));
      if (!role) return null;
      const limit = cleanEventLimit(st.S, role);
      if (!limit.ok || limit.limit.all) return null;
      const live = new Set(liveIn(s, st.o).filter((e) => limit.limit.all === false && limit.limit.eventIds.includes(e)));
      if (live.size !== limit.limit.eventIds.length) return null;
      const keptDeleted = assignedRows(s, st.u, st.o).filter((e) => s.events.get(e)?.deleted === true);
      const ids = assignmentsToSave(limit.limit.eventIds, live, keptDeleted);
      for (const e of EVENTS) s.memberEvents.delete(rowKey(st.u, st.o, e));
      s.limitRows.add(key(st.u, st.o));
      for (const e of ids) s.memberEvents.add(rowKey(st.u, st.o, e));
      return s;
    }
    case "WidenToAllEvents": {
      const role = s.members.get(key(st.u, st.o));
      if (!role) return null;
      const limit = cleanEventLimit("all", role);
      if (!limit.ok || !limit.limit.all) return null;
      clearLimitItems(s, st.u, st.o);
      return s;
    }
    case "CreateEvent": {
      if (s.events.has(st.e) || s.usedIds.has(st.e)) return null;
      const o = membershipCandidates(s, st.u).find((x) => {
        const role = s.members.get(key(st.u, x))!;
        return orgOf(st.e) === x && canWithin(role, scopeFrom(s, st.u, x, role), "event.create");
      });
      if (!o) return null;
      const role = s.members.get(key(st.u, o))!;
      const scope = scopeFrom(s, st.u, o, role);
      s.events.set(st.e, { deleted: false });
      if (assignsCreator(scope)) s.memberEvents.add(rowKey(st.u, o, st.e));
      return s;
    }
    case "DeleteEvent":
    case "RestoreEvent": {
      const ev = s.events.get(st.e);
      const from = st.kind === "DeleteEvent" ? false : true;
      if (!ev || ev.deleted !== from) return null;
      s.events.set(st.e, { deleted: !from });
      return s;
    }
    case "PurgeEvent": {
      if (s.events.get(st.e)?.deleted !== true) return null;
      s.events.delete(st.e);
      s.usedIds.add(st.e);
      for (const u of USERS) for (const o of ORGS) s.memberEvents.delete(rowKey(u, o, st.e));
      return s;
    }
    case "SwitchOrganisation":
      s.active.set(st.u, st.o);
      return s;
  }
};

const user = fc.constantFrom(...USERS);
const org = fc.constantFrom(...ORGS);
const event = fc.constantFrom(...EVENTS);
const role = fc.constantFrom(...ROLES);
const eventsIn = fc.subarray(EVENTS);
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant("InviteMember" as const), u: user, o: org, r: role, limit: fc.boolean(), S: eventsIn }).map((st) => ({
    ...st,
    S: st.limit ? st.S.filter((e) => orgOf(e) === st.o) : [],
  })),
  fc.record({ kind: fc.constant("AcceptInvitation" as const), u: user, o: org }),
  fc.record({ kind: fc.constant("ChangeRole" as const), u: user, o: org, r: role }),
  fc.record({ kind: fc.constant("ClearLimitAfterRoleChange" as const), u: user, o: org }),
  fc.record({ kind: fc.constant("RemoveMember" as const), u: user, o: org }),
  fc
    .record({ kind: fc.constant("NarrowToEvents" as const), u: user, o: org, S: eventsIn })
    .map((st) => ({ ...st, S: st.S.filter((e) => orgOf(e) === st.o) })),
  fc.record({ kind: fc.constant("WidenToAllEvents" as const), u: user, o: org }),
  fc.record({ kind: fc.constant("CreateEvent" as const), u: user, e: event }),
  fc.record({ kind: fc.constantFrom("DeleteEvent" as const, "RestoreEvent" as const, "PurgeEvent" as const), e: event }),
  fc.record({ kind: fc.constant("SwitchOrganisation" as const), u: user, o: org }),
);

const subsetsOf = <T>(xs: readonly T[]): T[][] => xs.reduce<T[][]>((all, x) => [...all, ...all.map((a) => [...a, x])], [[]]);

function enabledSteps(m: Model): Step[][] {
  const per = (f: (u: User, o: Org) => Step[]) => USERS.flatMap((u) => ORGS.flatMap((o) => f(u, o)));
  const kinds: Step[][] = [
    per((u, o) =>
      ROLES.flatMap((r) => [
        { kind: "InviteMember" as const, u, o, r, limit: false, S: [] },
        ...subsetsOf(eventsOf(o)).map((S) => ({ kind: "InviteMember" as const, u, o, r, limit: true, S })),
      ]),
    ),
    per((u, o) => [{ kind: "AcceptInvitation", u, o }]),
    per((u, o) => ROLES.map((r) => ({ kind: "ChangeRole" as const, u, o, r }))),
    per((u, o) => [{ kind: "ClearLimitAfterRoleChange", u, o }]),
    per((u, o) => [{ kind: "RemoveMember", u, o }]),
    per((u, o) => subsetsOf(eventsOf(o)).map((S) => ({ kind: "NarrowToEvents" as const, u, o, S }))),
    per((u, o) => [{ kind: "WidenToAllEvents", u, o }]),
    USERS.flatMap((u) => EVENTS.map((e) => ({ kind: "CreateEvent" as const, u, e }))),
    EVENTS.flatMap((e) => (["DeleteEvent", "RestoreEvent", "PurgeEvent"] as const).map((kind) => ({ kind, e }))),
    per((u, o) => [{ kind: "SwitchOrganisation", u, o }]),
  ];
  return kinds.map((steps) => steps.filter((st) => toModel(m, st) !== null)).filter((steps) => steps.length);
}

type Choice = { raw: Step | null; kind: number; pick: number };
const choice: fc.Arbitrary<Choice> = fc.record({
  raw: fc.oneof({ weight: 1, arbitrary: step }, { weight: 4, arbitrary: fc.constant(null) }),
  kind: fc.noBias(fc.nat({ max: 10_000 })),
  pick: fc.noBias(fc.nat({ max: 10_000 })),
});
const stepFor = (m: Model, c: Choice): Step => {
  if (c.raw) return c.raw;
  const kinds = enabledSteps(m);
  const steps = kinds[c.kind % kinds.length]!;
  return steps[c.pick % steps.length]!;
};

const sorted = (x: Iterable<string>) => [...x].sort();
function expectSameState(m: Model, s: Stored) {
  for (const u of USERS) {
    for (const o of ORGS) {
      expect(s.members.get(key(u, o)) ?? "none").toBe(m.role[u][o]);
      expect(s.limitRows.has(key(u, o))).toBe(m.limited[u][o]);
      expect(assignedRows(s, u, o)).toEqual(sorted(m.assigned[u][o]));
      const inv = m.invitation[u][o];
      const stored = s.invitations.get(key(u, o));
      expect(stored ? { role: stored.role, events: sorted(stored.eventIds ?? []) } : null).toEqual(
        inv ? { role: inv.role, events: sorted(inv.events) } : null,
      );
    }
  }
  for (const e of EVENTS) {
    const ev = s.events.get(e);
    const state = m.evState[e];
    expect(ev ? (ev.deleted ? "deleted" : "live") : "unmade or purged").toBe(
      state === "live" || state === "deleted" ? state : "unmade or purged",
    );
  }
}

describe("the Access model (models/Access.tla) and the code agree", () => {
  it("the model's grant table, narrowable roles and organisation-wide actions are the code's", () => {
    for (const r of ROLES) for (const a of ACTS) expect(MODEL_GRANTS[r].includes(a)).toBe(can(r, a));
    for (const r of ROLES) expect(MODEL_NARROWABLE.includes(r)).toBe(canBeNarrowed(r));
    for (const a of ACTS) expect(MODEL_ORG_WIDE.includes(a)).toBe(ORG_WIDE_ACTIONS.includes(a));
    expect(ORG_WIDE_ACTIONS.every((a) => (ACTS as readonly Action[]).includes(a))).toBe(true);
    for (const p of PLATFORM_ROLES)
      for (const a of PLATFORM_ACTIONS) expect((MODEL_PLATFORM_GRANTS[p] as readonly string[]).includes(a)).toBe(canPlatform(p, a));
    expect(PLATFORM_ACTIONS.filter((a) => (ACTIONS as readonly string[]).includes(a))).toEqual([]);
  });

  it("every generated sequence of the model's actions leaves the model and the code in the same state, allowing the same requests, all of them intended", () => {
    fc.assert(
      fc.property(fc.array(choice, { minLength: 1, maxLength: 60 }), (choices) => {
        let m = Init();
        let s = emptyStore();
        for (const c of choices) {
          const st = stepFor(m, c);
          const nextModel = toModel(m, st);
          const nextCode = toCode(s, st);
          expect(nextCode === null, `${st.kind} enabled in one and not the other`).toBe(nextModel === null);
          if (!nextModel || !nextCode) continue;
          m = nextModel;
          s = nextCode;
          expectSameState(m, s);
          for (const u of USERS) {
            for (const e of EVENTS) {
              for (const a of ACTS) {
                const allowed = serverAllows(s, u, e, a);
                expect(allowed, `${st.kind}: ${u} ${a} on ${e}`).toBe(CodeAllows(m, u, e, a));
                if (allowed) expect(Intended(m, u, e, a), `${u} ${a} on ${e} beyond what was intended`).toBe(true);
              }
            }
            for (const o of ORGS) {
              expect(subset(m.assigned[u][o], intersect(m.granted[u][o], new Set(eventsOf(o))))).toBe(true);
              if (m.role[u][o] === "admin") expect(scopeFrom(s, u, o, "admin").all).toBe(true);
            }
          }
        }
      }),
      { ...RUNS, numRuns: 600 },
    );
  });
});
