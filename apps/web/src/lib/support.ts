import { useQuery } from "@tanstack/react-query";
import type { OrgHealth, PlatformAction, PlatformRole, SupportTopic } from "@protocol/domain";
import { api } from "./api.ts";

export type SupportMessage = {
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

const APP_VERSION: string = __APP_VERSION__;

export const useSupportThread = (open: boolean) =>
  useQuery({
    queryKey: ["support"],
    queryFn: () =>
      api<{ messages: SupportMessage[]; earlier: boolean; team: string[]; staffReadAt: number | null; unread: number }>("/api/support"),
    enabled: open,
    refetchInterval: open ? 5000 : false,
    refetchIntervalInBackground: false,
  });

export const useSupportUnread = (enabled: boolean) =>
  useQuery({
    queryKey: ["support-unread"],
    queryFn: () => api<{ unread: number }>("/api/support/unread").then((r) => r.unread),
    enabled,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

export function sendSupport(m: { body: string; topic?: SupportTopic | null; screenshot?: string | null }) {
  return api<{ message: SupportMessage }>("/api/support/messages", {
    method: "POST",
    body: {
      body: m.body,
      topic: m.topic ?? null,
      screenshot: m.screenshot ?? null,
      page: window.location.pathname,
      appVersion: APP_VERSION,
    },
  });
}

export async function shrinkPicture(file: File, max = 1280): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image"));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type ConsoleMe = {
  platform: PlatformRole;
  grants: PlatformAction[];
  user: { id: string; name: string; firstName: string };
  team: string[];
  supportInbox: boolean;
};
export type ConsoleOrg = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  slug: string;
  createdAt: number;
  members: number;
  pendingInvites: number;
  events: number;
  sampleEvents: number;
  lastActivityAt: number | null;
  health: OrgHealth;
};
export type InboxThread = {
  id: string;
  orgId: string;
  orgName: string;
  userName: string;
  lastFrom: string;
  updatedAt: number;
  preview: string;
  unread: number;
};
export type ThreadDetail = {
  thread: { id: string; orgId: string; orgName: string; userName: string; role: string | null; userReadAt: number | null };
  messages: SupportMessage[];
  earlier: boolean;
};

export const useConsoleMe = () =>
  useQuery({ queryKey: ["console-me"], queryFn: () => api<ConsoleMe>("/api/console/me"), staleTime: 60_000 });
export const useConsoleOrgs = (enabled: boolean) =>
  useQuery({
    queryKey: ["console-orgs"],
    queryFn: () => api<{ orgs: ConsoleOrg[] }>("/api/console/orgs").then((r) => r.orgs),
    enabled,
    refetchInterval: 30_000,
  });
export const useInbox = (enabled: boolean) =>
  useQuery({
    queryKey: ["console-inbox"],
    queryFn: () => api<{ threads: InboxThread[] }>("/api/console/support/threads").then((r) => r.threads),
    enabled,
    refetchInterval: 10_000,
  });
export const useInboxUnread = (enabled: boolean) =>
  useQuery({
    queryKey: ["console-unread"],
    queryFn: () => api<{ unread: number }>("/api/console/support/unread").then((r) => r.unread),
    enabled,
    refetchInterval: 15_000,
  });
export const useThread = (id: string | null) =>
  useQuery({
    queryKey: ["console-thread", id],
    queryFn: () => api<ThreadDetail>(`/api/console/support/threads/${id}`),
    enabled: !!id,
    refetchInterval: 5000,
  });
