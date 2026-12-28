import { useState } from "react";
import { firstInvitation, inviteStage, reach, type Guest, type MessageKind } from "@protocol/domain";
import type { useMessages } from "../../lib/invites.ts";
import { useCompose, useReach } from "./compose.tsx";

export const AUDIENCES = ["none", "waiting", "failed", "all"] as const;
export type Audience = (typeof AUDIENCES)[number];
type Who = Audience | "emailFallback";

const pad = (n: number) => String(n).padStart(2, "0");
function tomorrowAtTen(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}

export function useNewSend(eventId: string, guests: Guest[], msgs: ReturnType<typeof useMessages>, enabled: boolean) {
  const c = useCompose(eventId, "invitation", enabled);
  const [who, setWho] = useState<Who>("none");
  const [cats, setCats] = useState<string[]>([]);
  const [minStars, setMinStars] = useState(0);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [later, setLater] = useState(false);
  const [at, setAt] = useState(tomorrowAtTen);

  const latestOf = (g: Guest) => msgs.latest.get(g.id);
  const failed = (g: Guest) => inviteStage(latestOf(g), g.status) === "failed";
  const failedElsewhere = (g: Guest) => failed(g) && latestOf(g)?.channel !== "email";
  const firstInvite = (g: Guest) => firstInvitation(g, msgs.latest, msgs.heldByASheet);
  const belongs: Record<Who, (g: Guest) => boolean> = {
    none: (g) => firstInvite(g) === "open",
    waiting: (g) => inviteStage(latestOf(g), g.status) === "waiting",
    failed,
    all: () => true,
    emailFallback: failedElsewhere,
  };
  const filtered = guests.filter((g) => (cats.length === 0 || (g.typeId !== null && cats.includes(g.typeId))) && g.stars >= minStars);
  const audience = filtered.filter(belongs[who]);
  const list = audience.filter((g) => !excluded.has(g.id));
  const heldOutOfTheNotInvited =
    who === "none" && c.kind === "invitation" ? filtered.filter((g) => firstInvite(g) === "held_by_a_sheet") : [];
  const asked = [...list, ...heldOutOfTheNotInvited];
  const r = useReach(asked, c, msgs);
  const total = r.send.length + r.fallback.length;

  const aim = (next: Who, kind: MessageKind) => {
    setWho(next);
    c.setKind(kind);
    setExcluded(new Set());
  };
  const aimAtEveryone = (next: Who, kind: MessageKind) => {
    aim(next, kind);
    setCats([]);
    setMinStars(0);
  };

  return {
    c,
    r,
    total,
    leftOut: asked.length - total,
    audience,
    list,
    who: who === "emailFallback" ? "failed" : who,
    pickAudience: (next: Audience) => aim(next, next === "waiting" ? "reminder" : next === "all" ? c.kind : "invitation"),
    pickChannel: (x: typeof c.channel) => {
      c.pickChannel(x);
      if (x !== "email" && who === "emailFallback") setWho("failed");
    },
    pickKind: (kind: MessageKind) => (kind === "reminder" ? aim("waiting", kind) : c.setKind(kind)),
    cats,
    toggleCat: (id: string) => setCats(cats.includes(id) ? cats.filter((x) => x !== id) : [...cats, id]),
    minStars,
    setMinStars,
    excluded,
    toggleGuest: (id: string) => {
      const next = new Set(excluded);
      if (!next.delete(id)) next.add(id);
      setExcluded(next);
    },
    later,
    setLater,
    at,
    setAt,
    runAt: later ? new Date(at).getTime() : null,
    notInvited: guests.filter(belongs.none).length,
    emailFallbackN: reach(guests.filter(failedElsewhere), "email", {
      stopped: msgs.stopped,
      alreadySent: msgs.invited.email,
      heldByASheet: msgs.heldByASheet,
    }).send.length,
    remind: () => aimAtEveryone("waiting", "reminder"),
    resendByEmail: () => {
      c.pickChannel("email");
      aimAtEveryone("emailFallback", "invitation");
    },
    sent: () => setExcluded(new Set()),
  };
}
export type NewSendState = ReturnType<typeof useNewSend>;
