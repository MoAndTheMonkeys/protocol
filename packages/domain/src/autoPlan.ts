import { answersOpen } from "./sends.ts";
import { PENDING_STATUSES, type Status } from "./status.ts";
import { OUTSIDE_CHANNEL, PREPARED } from "./senderExport.ts";
import { type AutoConfig, type AutoOrgSettings, type AutoRule, anyRuleOn, stepId } from "./autoConfig.ts";
import { quietEndsAt, stepDueAt, MIN_GAP_MS, HOUR_MS, inQuietHours } from "./autoTimes.ts";

export type ChannelChoice = { channel: "whatsapp" | "email"; template: boolean } | { none: "no_channel" | "no_template" | "whatsapp_held" };

export function chooseChannel(
  g: { phone: string | null; email: string | null; inWindow: boolean },
  opts: { prefer: "whatsapp" | "email"; whatsappOn: boolean; hasTemplate: boolean; whatsappHeld?: boolean },
): ChannelChoice {
  const waPossible = Boolean(g.phone) && opts.whatsappOn;
  const waOk = waPossible && (g.inWindow || opts.hasTemplate);
  const mailOk = Boolean(g.email);
  const order: ("whatsapp" | "email")[] = opts.prefer === "email" ? ["email", "whatsapp"] : ["whatsapp", "email"];
  for (const c of order) {
    if (c === "whatsapp" && waOk) return { channel: "whatsapp", template: !g.inWindow };
    if (c === "email" && mailOk) return { channel: "email", template: false };
  }
  if (g.phone && !opts.whatsappOn && opts.whatsappHeld) return { none: "whatsapp_held" };
  return { none: waPossible ? "no_template" : "no_channel" };
}

export type AutoKind = "invitation" | "reminder" | "details";

export type AutoGuest = {
  id: string;
  status: Status;
  createdAt: number;
  phone: string | null;
  email: string | null;
  stopped: boolean;
  inWindow: boolean;
  answerVia: string | null;
};

export type AutoMessage = {
  id: string;
  guestId: string | null;
  channel: string;
  kind: string;
  state: string;
  errorCode: string | null;
  createdAt: number;
  dedupeKey: string | null;
  sentAt?: number | null;
};

export type AutoInput = {
  now: number;
  config: AutoConfig;
  org: AutoOrgSettings;
  event: { status: string; startsOn: string | null; startAt: number | null };
  eventPaused: boolean;
  consent: boolean;
  inviteSince: number | null;
  whatsappOn: boolean;
  whatsappHeld?: boolean;
  orgUsed: number;
  eventUsed: number;
  guests: readonly AutoGuest[];
  messages: readonly AutoMessage[];
  marks: ReadonlySet<string>;
  maxPerRun?: number;
};

type RuleWithNoEarlierSend = Exclude<AutoRule, "fallback">;
export type AutoSend = {
  key: string;
  guestId: string;
  step: string;
  channel: "whatsapp" | "email";
  kind: AutoKind;
  template: boolean;
  dueAt: number;
} & ({ rule: RuleWithNoEarlierSend } | { rule: "fallback"; answersSendOf: number });
export type AutoCall = { key: string; guestId: string; rule: AutoRule; reason: "no_channel" | "not_delivered" };
export type AutoHoldReason =
  | "quiet_hours"
  | "org_limit"
  | "event_limit"
  | "next_run"
  | "no_template"
  | "no_channel"
  | "whatsapp_held"
  | "do_not_message"
  | "paused"
  | "org_paused"
  | "no_consent";
export type AutoHeld = { guestId: string; rule: AutoRule; step: string; reason: AutoHoldReason };
export type AutoUpcoming = { rule: AutoRule; step: string; at: number; count: number };
export type AutoPlan = {
  blocked: "event_closed" | "event_started" | "off" | null;
  sends: AutoSend[];
  calls: AutoCall[];
  held: AutoHeld[];
  upcoming: AutoUpcoming[];
  resumeAt: number | null;
};

const pending = (s: Status) => PENDING_STATUSES.includes(s);
const REACHED = new Set(["sent", "delivered", "read", "answered"]);
const NO_FALLBACK = new Set(["do_not_message", "guest_removed", "event_removed"]);
export const MAX_PER_RUN = 2000;

export const autoKey = {
  invite: (guestId: string) => `auto:invite:${guestId}`,
  remind: (step: string, guestId: string) => `auto:remind:${step}:${guestId}`,
  fallback: (messageId: string) => `auto:fallback:${messageId}`,
  details: (guestId: string) => `auto:details:${guestId}`,
  call: (rule: AutoRule, ref: string) => `auto:call:${rule}:${ref}`,
  retry: (messageId: string) => `auto:retry:${messageId}`,
};

const RETRY_PREFIX = "auto:retry:";
export const retriedFrom = (dedupeKey: string | null | undefined): string | null =>
  dedupeKey?.startsWith(RETRY_PREFIX) ? dedupeKey.slice(RETRY_PREFIX.length) || null : null;

const PRIORITY: Record<AutoRule, number> = { details: 0, fallback: 1, remind: 2, invite: 3 };

const earlierFirstAndASheetAfterASendOfItsMoment = (a: AutoMessage, b: AutoMessage): number =>
  a.createdAt - b.createdAt || Number(a.channel === OUTSIDE_CHANNEL) - Number(b.channel === OUTSIDE_CHANNEL);

const inASheetNotHandedOver = (m: AutoMessage): boolean => m.channel === OUTSIDE_CHANNEL && m.kind === "invitation" && m.state === PREPARED;

const reachedTheGuestAt = (m: AutoMessage): number => (m.channel === OUTSIDE_CHANNEL ? (m.sentAt ?? m.createdAt) : m.createdAt);

export function planAuto(p: AutoInput): AutoPlan {
  const out: AutoPlan = { blocked: null, sends: [], calls: [], held: [], upcoming: [], resumeAt: null };
  const c = p.config;
  if (!answersOpen(p.event.status)) return { ...out, blocked: "event_closed" };
  if (!anyRuleOn(c)) return { ...out, blocked: "off" };

  const used = new Set<string>(p.marks);
  const byGuest = new Map<string, AutoMessage[]>();
  for (const m of p.messages) {
    if (m.dedupeKey) used.add(m.dedupeKey);
    if (!m.guestId) continue;
    const list = byGuest.get(m.guestId);
    if (list) list.push(m);
    else byGuest.set(m.guestId, [m]);
  }
  for (const list of byGuest.values()) list.sort(earlierFirstAndASheetAfterASendOfItsMoment);
  const startAt = p.event.startAt;
  const beforeStart = startAt === null || p.now < startAt;
  if (!beforeStart) return { ...out, blocked: "event_started" };

  const want: AutoSend[] = [];
  const held: AutoHeld[] = [];
  const calls: AutoCall[] = [];
  const upcoming = new Map<string, AutoUpcoming>();
  const ahead = (rule: AutoRule, step: string, due: number) => {
    const goesAt = quietEndsAt(due, p.org);
    const k = `${rule}|${step}`;
    const u = upcoming.get(k);
    if (u) {
      u.count++;
      u.at = Math.min(u.at, goesAt);
    } else upcoming.set(k, { rule, step, at: goesAt, count: 1 });
  };
  const sendOrHold = (
    g: AutoGuest,
    rule: RuleWithNoEarlierSend,
    step: string,
    key: string,
    kind: AutoKind,
    choice: ChannelChoice,
    dueAt: number,
  ) => {
    if ("none" in choice) held.push({ guestId: g.id, rule, step, reason: choice.none });
    else want.push({ key, guestId: g.id, rule, step, channel: choice.channel, kind, template: choice.template, dueAt });
  };
  const inviteChannelOf = (msgs: readonly AutoMessage[]): "whatsapp" | "email" => {
    const inv = [...msgs]
      .reverse()
      .find((m) => m.kind === "invitation" && (m.channel === "whatsapp" || m.channel === "email") && REACHED.has(m.state));
    return inv ? (inv.channel as "whatsapp" | "email") : c.invite.channel;
  };

  for (const g of p.guests) {
    const msgs = byGuest.get(g.id) ?? [];
    const outbound = msgs.filter((m) => m.kind !== "reply");

    if (
      c.invite.on &&
      pending(g.status) &&
      p.inviteSince !== null &&
      g.createdAt >= p.inviteSince &&
      !outbound.some((m) => m.kind === "invitation")
    ) {
      const key = autoKey.invite(g.id);
      if (!used.has(key)) {
        if (g.stopped) held.push({ guestId: g.id, rule: "invite", step: "", reason: "do_not_message" });
        else {
          const choice = chooseChannel(g, {
            prefer: c.invite.channel,
            whatsappOn: p.whatsappOn,
            whatsappHeld: p.whatsappHeld,
            hasTemplate: Boolean(c.template),
          });
          if ("none" in choice && choice.none === "no_channel") {
            const ck = autoKey.call("invite", g.id);
            if (!used.has(ck)) calls.push({ key: ck, guestId: g.id, rule: "invite", reason: "no_channel" });
          } else sendOrHold(g, "invite", "", key, "invitation", choice, p.now);
        }
      }
    }

    const invitations = outbound.filter((m) => m.kind === "invitation" && REACHED.has(m.state));
    if (c.remind.on && pending(g.status) && invitations.length && beforeStart && !g.stopped) {
      const invitedAt = Math.min(...invitations.map(reachedTheGuestAt));
      const steps = c.remind.steps
        .map((s) => ({ id: stepId(s), due: stepDueAt(s, { startsOn: p.event.startsOn, invitedAt }) }))
        .filter(
          (s): s is { id: string; due: number } =>
            s.due !== null && s.due >= invitedAt + MIN_GAP_MS && (startAt === null || s.due < startAt),
        );
      const due = steps.filter((s) => s.due <= p.now).sort((a, b) => b.due - a.due)[0];
      if (due) {
        const key = autoKey.remind(due.id, g.id);
        const covered = used.has(key) || outbound.some((m) => m.kind === "reminder" && m.createdAt >= due.due - MIN_GAP_MS);
        if (!covered) {
          const choice = chooseChannel(g, {
            prefer: inviteChannelOf(outbound),
            whatsappOn: p.whatsappOn,
            whatsappHeld: p.whatsappHeld,
            hasTemplate: Boolean(c.template),
          });
          sendOrHold(g, "remind", due.id, key, "reminder", choice, due.due);
        }
      }
      for (const s of steps) if (s.due > p.now && !used.has(autoKey.remind(s.id, g.id))) ahead("remind", s.id, s.due);
    }

    const last = [...outbound].reverse().find((m) => m.kind === "invitation" || m.kind === "reminder");
    if (c.fallback.on && last && pending(g.status) && !g.stopped && (last.channel === "whatsapp" || last.channel === "email")) {
      const origin = retriedFrom(last.dedupeKey) ?? last.id;
      const key = autoKey.fallback(origin);
      const ck = autoKey.call("fallback", origin);
      const mailKind = last.kind === "reminder" ? "reminder" : "invitation";
      const since = (outbound.find((m) => m.id === origin) ?? last).createdAt;
      const emailed =
        last.channel === "whatsapp" &&
        outbound.some(
          (m) =>
            m.channel === "email" &&
            m.kind === mailKind &&
            m.state !== "failed" &&
            (m.state === "queued" || m.state === "sending" || m.createdAt >= since || (m.sentAt ?? -Infinity) >= since),
        );
      const failed = !emailed && last.state === "failed" && !NO_FALLBACK.has(last.errorCode ?? "");
      const lateAt = last.createdAt + c.fallback.hours * HOUR_MS;
      const late = !emailed && last.channel === "whatsapp" && last.state === "sent" && lateAt <= p.now;
      if (failed || late) {
        if (last.channel === "whatsapp" && g.email) {
          const aSheetHoldsTheInvitation = mailKind === "invitation" && outbound.some(inASheetNotHandedOver);
          if (!used.has(key) && !aSheetHoldsTheInvitation)
            want.push({
              key,
              guestId: g.id,
              rule: "fallback",
              step: "",
              channel: "email",
              kind: mailKind,
              template: false,
              dueAt: failed ? last.createdAt : lateAt,
              answersSendOf: last.createdAt,
            });
        } else {
          if (!used.has(ck)) calls.push({ key: ck, guestId: g.id, rule: "fallback", reason: "not_delivered" });
        }
      } else if (!emailed && last.channel === "whatsapp" && last.state === "sent" && !used.has(key) && !used.has(ck))
        ahead("fallback", "", lateAt);
    }

    if (c.details.on && g.status === "confirmed" && startAt !== null && beforeStart && !g.stopped) {
      const key = autoKey.details(g.id);
      if (!used.has(key)) {
        const dueAt = startAt - c.details.hours * HOUR_MS;
        if (dueAt > p.now) ahead("details", "", dueAt);
        else {
          const answered = [...outbound]
            .reverse()
            .find((m) => m.state === "answered" && (m.channel === "whatsapp" || m.channel === "email"));
          const prefer = answered
            ? (answered.channel as "whatsapp" | "email")
            : g.answerVia === "whatsapp"
              ? "whatsapp"
              : inviteChannelOf(outbound);
          const choice = chooseChannel(g, {
            prefer,
            whatsappOn: p.whatsappOn,
            whatsappHeld: p.whatsappHeld,
            hasTemplate: Boolean(c.detailsTemplate),
          });
          sendOrHold(g, "details", "", key, "details", choice, dueAt);
        }
      }
    }
  }

  const heldBySwitchOrConsent: AutoHoldReason | null = p.org.paused
    ? "org_paused"
    : p.eventPaused
      ? "paused"
      : !p.consent
        ? "no_consent"
        : null;
  if (heldBySwitchOrConsent) {
    out.held = [
      ...held,
      ...want.map((w) => ({ guestId: w.guestId, rule: w.rule, step: w.step, reason: heldBySwitchOrConsent })),
      ...calls.map((x) => ({ guestId: x.guestId, rule: x.rule, step: "", reason: heldBySwitchOrConsent })),
    ];
    out.upcoming = [...upcoming.values()].sort((a, b) => a.at - b.at);
    return out;
  }
  out.calls = calls;
  want.sort(
    (a, b) => PRIORITY[a.rule] - PRIORITY[b.rule] || a.dueAt - b.dueAt || (a.guestId < b.guestId ? -1 : a.guestId > b.guestId ? 1 : 0),
  );
  if (inQuietHours(p.now, p.org)) {
    out.resumeAt = quietEndsAt(p.now, p.org);
    out.held = [...held, ...want.map((w) => ({ guestId: w.guestId, rule: w.rule, step: w.step, reason: "quiet_hours" as const }))];
  } else {
    const orgLeft = Math.max(0, p.org.dailyLimit - p.orgUsed);
    const eventLeft = c.eventLimit === null ? Infinity : Math.max(0, c.eventLimit - p.eventUsed);
    const runLeft = p.maxPerRun ?? MAX_PER_RUN;
    const room = Math.min(orgLeft, eventLeft, runLeft);
    const why: AutoHoldReason = room === orgLeft ? "org_limit" : room === eventLeft ? "event_limit" : "next_run";
    out.sends = want.slice(0, room);
    out.held = [...held, ...want.slice(room).map((w) => ({ guestId: w.guestId, rule: w.rule, step: w.step, reason: why }))];
  }
  out.upcoming = [...upcoming.values()].sort((a, b) => a.at - b.at);
  return out;
}

export function planSummary(plan: AutoPlan): {
  next: { rule: AutoRule; step: string; count: number }[];
  calls: number;
  held: { reason: AutoHoldReason; count: number }[];
} {
  const next = new Map<string, { rule: AutoRule; step: string; count: number }>();
  for (const s of plan.sends) {
    const k = `${s.rule}|${s.step}`;
    const n = next.get(k);
    if (n) n.count++;
    else next.set(k, { rule: s.rule, step: s.step, count: 1 });
  }
  const held = new Map<AutoHoldReason, number>();
  for (const h of plan.held) held.set(h.reason, (held.get(h.reason) ?? 0) + 1);
  return {
    next: [...next.values()].sort((a, b) => PRIORITY[a.rule] - PRIORITY[b.rule]),
    calls: plan.calls.length,
    held: [...held].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  };
}
