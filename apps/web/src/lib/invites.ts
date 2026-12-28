import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  heldByASheet,
  latestByGuest,
  type AutoConfig,
  type AutoOrgSettings,
  type Channel,
  type MessageKind,
  type MessageView,
  type SendView,
  type TemplateButton,
} from "@protocol/domain";
import { api } from "./api.ts";
import { lang } from "./i18n.ts";

type ChannelSummary = {
  provider: string;
  mode: string | null;
  displayNumber: string | null;
  senderName: string | null;
  webhookSet: boolean;
  connectedAt: number;
};
type PlatformSender = {
  configured: boolean;
  held: boolean;
  displayNumber: string | null;
  dailyLimit: number;
  monthlyLimit: number;
  used: { today: number; month: number };
};
export type Channels = {
  whatsapp: ChannelSummary | null;
  email: ChannelSummary | null;
  queueReady: boolean;
  whatsappSender?: "own" | "platform" | null;
  platform?: PlatformSender | null;
};
export type TemplateView = {
  name: string;
  language: string;
  status: string;
  category: string;
  body: string;
  buttons: TemplateButton[];
  usable: boolean;
  problem: string | null;
  namedParams?: boolean;
};
export const templateKey = (x: { name: string; language: string }) => `${x.name}|${x.language}`;
export function templateSnippet(x: Pick<TemplateView, "body" | "name">): string {
  const words = x.body
    .replace(/\{\{[^}]*\}\}\.?/g, "…")
    .replace(/\s+/g, " ")
    .trim();
  return /\p{L}/u.test(words) ? words : x.name;
}
const languages = new Intl.DisplayNames([lang], { type: "language" });
export const languageName = (code: string) => languages.of(code.replace("_", "-")) ?? code;
export type Reply = {
  id: string;
  guestId: string | null;
  channel: string;
  meaning: string | null;
  body: string | null;
  at: number;
  lastDigits: string | null;
};
export type Messages = {
  version?: string;
  messages: MessageView[];
  replies: Reply[];
  needsCall: Record<string, number>;
  doNotMessage: string[];
  oldLinks: string[];
};
export type SendResult =
  { queued: number; skipped: { guestId: string; reason: string }[]; batchId: string } | { scheduled: { id: string; runAt: number } };

export const useChannels = (enabled = true) =>
  useQuery({ queryKey: ["channels"], enabled, queryFn: () => api<Channels>("/api/channels"), staleTime: 30_000 });

export const useTemplates = (enabled: boolean) =>
  useQuery({
    queryKey: ["templates"],
    enabled,
    staleTime: 60_000,
    queryFn: () => api<{ templates: TemplateView[] }>("/api/channels/whatsapp/templates").then((r) => r.templates),
  });

async function readMessages(eventId: string, shown: Messages | undefined): Promise<Messages> {
  const known = shown?.version ? `?version=${shown.version}` : "";
  const answer = await api<Messages | { unchanged: true }>(`/api/events/${eventId}/messages${known}`);
  return "unchanged" in answer ? shown! : answer;
}

export function useMessages(eventId: string | null, enabled = true) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["messages", eventId],
    enabled: !!eventId && enabled,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    queryFn: () => readMessages(eventId!, qc.getQueryData<Messages>(["messages", eventId])),
  });
  const data = query.data;
  const derived = useMemo(() => {
    const latest = latestByGuest(data?.messages ?? []);
    const stopped = new Set(data?.doNotMessage ?? []);
    const oldLinks = new Set(data?.oldLinks ?? []);
    const byGuest = new Map<string, MessageView[]>();
    for (const m of data?.messages ?? []) if (m.guestId) byGuest.set(m.guestId, [...(byGuest.get(m.guestId) ?? []), m]);
    const repliesByGuest = new Map<string, Reply[]>();
    for (const r of data?.replies ?? []) if (r.guestId) repliesByGuest.set(r.guestId, [...(repliesByGuest.get(r.guestId) ?? []), r]);
    const strayReplies = (data?.replies ?? []).filter((r) => r.guestId === null);
    const invited: Record<Channel, Set<string>> = { whatsapp: new Set(), email: new Set() };
    for (const m of data?.messages ?? [])
      if (m.guestId && m.kind === "invitation" && m.state !== "failed" && !m.linkStopped && m.channel !== "outside")
        invited[m.channel].add(m.guestId);
    return { latest, stopped, oldLinks, byGuest, repliesByGuest, strayReplies, invited, heldByASheet: heldByASheet(data?.messages ?? []) };
  }, [data]);
  return { query, ...derived };
}

export const useSends = (eventId: string, enabled = true) =>
  useQuery({
    queryKey: ["sends", eventId],
    enabled,
    refetchInterval: 10_000,
    queryFn: () => api<{ sends: SendView[] }>(`/api/events/${eventId}/sends`).then((r) => r.sends),
  });

export const useConsent = (eventId: string, enabled = true) =>
  useQuery({
    queryKey: ["consent", eventId],
    enabled,
    queryFn: () =>
      api<{ wording: string; organisationName: string; consent: { userName: string | null; at: number; wording: string } | null }>(
        `/api/events/${eventId}/consent`,
      ),
  });

export type SendRequest = {
  eventId: string;
  channel: Channel;
  kind: MessageKind;
  guestIds: string[];
  template: { name: string; language: string } | null;
  runAt: number | null;
};

export async function sendMessages(r: SendRequest): Promise<SendResult> {
  await api(`/api/events/${r.eventId}/consent`, { method: "POST", body: { accepted: true } });
  const path = r.kind === "reminder" ? "reminders" : "invitations";
  return api<SendResult>(`/api/events/${r.eventId}/${path}`, {
    method: "POST",
    body: {
      channel: r.channel,
      guestIds: r.guestIds,
      ...(r.template ? { template: r.template } : {}),
      ...(r.runAt ? { runAt: r.runAt } : {}),
    },
  });
}

export function useRefreshSends(eventId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["messages", eventId] });
    void qc.invalidateQueries({ queryKey: ["sends", eventId] });
    void qc.invalidateQueries({ queryKey: ["consent", eventId] });
  };
}

export type AutoTemplateRef = { name: string; language: string } | null;
export type AutoConfigView = Omit<AutoConfig, "template" | "detailsTemplate"> & {
  template: AutoTemplateRef;
  detailsTemplate: AutoTemplateRef;
};
export type AutoCardData = {
  config: AutoConfigView;
  paused: boolean;
  consent: { userName: string | null; at: number } | null;
  inviteSince: number | null;
  updatedBy: string | null;
  updatedAt: number | null;
  lastRunAt: number | null;
  org: AutoOrgSettings;
  whatsapp: boolean;
  queueReady: boolean;
  open: boolean;
  canEdit: boolean;
  canEditOrg: boolean;
  now: number;
  preview: {
    blocked: "event_closed" | "event_started" | "off" | null;
    next: { rule: string; step: string; count: number }[];
    calls: number;
    held: { reason: string; count: number }[];
    upcoming: { rule: string; step: string; at: number; count: number }[];
    resumeAt: number | null;
  } | null;
  today: { org: number; byRule: Record<string, number> };
  log: {
    messages: {
      id: string;
      guestId: string | null;
      guest: string;
      rule: string | null;
      step: string | null;
      channel: string;
      kind: string;
      state: string;
      errorCode: string | null;
      at: number;
    }[];
    calls: { id: string; guestId: string; guest: string; rule: string; reason: string; at: number }[];
  };
};

export const useAuto = (eventId: string, enabled = true) =>
  useQuery({
    queryKey: ["auto", eventId],
    enabled,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    queryFn: () => api<AutoCardData>(`/api/events/${eventId}/auto`),
  });
