export const ROLES = ["admin", "manager", "coordinator", "door", "client"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "branding.edit",
  "member.manage",
  "event.create",
  "event.edit",
  "event.delete",
  "guest.read",
  "guest.readPhones",
  "guest.add",
  "guest.update",
  "guest.delete",
  "guest.import",
  "guest.export",
  "guest.exportPhones",
  "event.close",
  "event.reopen",
  "report.read",
  "dashboard.read",
  "assistant.use",
  "assistant.usage",
  "channel.manage",
  "invite.send",
  "message.read",
  "library.read",
  "library.manage",
  "event.configure",
  "support.chat",
  "people.read",
  "people.edit",
  "venue.manage",
  "seating.place",
  "seating.read",
  "seating.totals",
  "door.read",
  "arrival.mark",
  "photo.read",
  "photo.manage",
  "card.read",
  "card.manage",
] as const;
export type Action = (typeof ACTIONS)[number];

const GRANTS: Record<Role, readonly Action[]> = {
  admin: ACTIONS,
  manager: [
    "event.create",
    "event.edit",
    "guest.read",
    "guest.readPhones",
    "guest.add",
    "guest.update",
    "guest.delete",
    "guest.import",
    "guest.export",
    "guest.exportPhones",
    "event.close",
    "report.read",
    "dashboard.read",
    "assistant.use",
    "invite.send",
    "message.read",
    "library.read",
    "event.configure",
    "support.chat",
    "people.read",
    "people.edit",
    "venue.manage",
    "seating.place",
    "seating.read",
    "seating.totals",
    "door.read",
    "arrival.mark",
    "photo.read",
    "photo.manage",
    "card.read",
    "card.manage",
  ],
  coordinator: [
    "guest.read",
    "guest.readPhones",
    "guest.add",
    "guest.update",
    "report.read",
    "dashboard.read",
    "message.read",
    "support.chat",
    "seating.read",
    "seating.totals",
    "door.read",
    "arrival.mark",
    "photo.read",
    "card.read",
  ],
  door: ["door.read", "arrival.mark", "photo.read", "support.chat"],
  client: ["report.read", "dashboard.read", "support.chat", "seating.totals"],
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role | null | undefined, action: Action): boolean {
  if (!role || !isRole(role)) return false;
  return GRANTS[role].includes(action);
}

const ALL_GUEST_FIELDS = [
  "honorific",
  "name",
  "position",
  "entity",
  "phone",
  "email",
  "typeId",
  "status",
  "sessionId",
  "seats",
  "stars",
  "notes",
  "details",
] as const;

const CALLER_FIELDS = ["status", "sessionId", "seats", "notes", "details"] as const;

export function editableFields(role: Role): readonly string[] {
  if (role === "admin" || role === "manager") return ALL_GUEST_FIELDS;
  if (role === "coordinator") return CALLER_FIELDS;
  return [];
}

export function needsSecondFactor(role: Role | null | undefined): boolean {
  return role === "admin";
}

export function grantsOf(role: Role): Action[] {
  return [...GRANTS[role]];
}

export const PLATFORM_ROLES = ["owner", "support"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_ACTIONS = ["console.open", "org.list", "org.create", "support.inbox", "support.reply", "whatsapp.platform"] as const;
export type PlatformAction = (typeof PLATFORM_ACTIONS)[number];

const PLATFORM_GRANTS: Record<PlatformRole, readonly PlatformAction[]> = {
  owner: PLATFORM_ACTIONS,
  support: ["console.open", "support.inbox", "support.reply"],
};

export function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === "string" && (PLATFORM_ROLES as readonly string[]).includes(value);
}

export function canPlatform(role: PlatformRole | null | undefined, action: PlatformAction): boolean {
  if (!role || !isPlatformRole(role)) return false;
  return PLATFORM_GRANTS[role].includes(action);
}

export function platformNeedsSecondFactor(role: PlatformRole | null | undefined): boolean {
  return isPlatformRole(role);
}

export function platformGrantsOf(role: PlatformRole | null | undefined): PlatformAction[] {
  return role && isPlatformRole(role) ? [...PLATFORM_GRANTS[role]] : [];
}

export function parseAllowList(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => (x.includes("@") ? x.toLowerCase() : x));
}

export type PlatformUser = { id: string; email: string; emailVerified?: boolean | null };

export function listNames(list: readonly string[], u: PlatformUser): boolean {
  const email = u.email.trim().toLowerCase();
  return list.some((x) => (x.includes("@") ? Boolean(u.emailVerified) && x === email : x === u.id));
}

export function platformRoleOf(
  u: PlatformUser | null | undefined,
  lists: { owners?: string | null; support?: string | null },
): PlatformRole | null {
  if (!u) return null;
  if (listNames(parseAllowList(lists.owners), u)) return "owner";
  if (listNames(parseAllowList(lists.support), u)) return "support";
  return null;
}
