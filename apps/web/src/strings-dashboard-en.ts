import type { dashboardAr } from "./strings-dashboard.ts";

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

export const dashboardEn: typeof dashboardAr = {
  of: (a: number, b: number) => `${a} of ${b}`,
  dashTitle: "Dashboard",
  dashOfGuests: (n: number, rate: string) => (n === 0 ? "No guests yet" : `of ${plural(n, "guest", "guests")} (${rate})`),
  dashOfSeats: (n: number) => (n === 0 ? "No seats" : `of ${plural(n, "seat", "seats")} for all invited`),
  dashAnswers: "Guests' answers",
  dashArrivals: "Arrivals",
  dashByCategory: "Confirmed guests by category",
  feedLastHour: "The last hour",
  feedToday: "Today",
  feedYesterday: "Yesterday",
  recent: "Latest updates",
  recentEmpty: "No updates yet",
  feedConfirmed: (g: string) => `${g} confirmed`,
  feedDeclined: (g: string) => `${g} declined`,
  feedStatus: (g: string, s: string) => `${g}: ${s}`,
  feedConfirmedByTeam: (g: string, by: string | null) => `${by ? `${by} from the team` : "The team"} confirmed ${g}'s attendance`,
  feedDeclinedByTeam: (g: string, by: string | null) => `${by ? `${by} from the team` : "The team"} marked ${g} as declined`,
  feedStatusByTeam: (g: string, s: string, by: string | null) => `${by ? `${by} from the team` : "The team"} set ${g}'s status to "${s}"`,
  feedSeats: (g: string, n: string) => `${g}: ${plural(Number(n), "seat", "seats")}`,
  feedSession: (g: string) => `${g}'s session changed`,
  feedAdd: (g: string) => `${g} added`,
  feedImport: (n: string) => `Imported ${plural(Number(n), "guest", "guests")}`,
  feedImportUndo: (n: string) => `Undid an import of ${plural(Number(n), "guest", "guests")}`,
  feedDelete: (g: string) => `${g} deleted`,
  feedRestore: (g: string) => `${g} restored`,
  feedOther: (g: string) => `${g} edited`,
  feedExport: (withPhones: boolean, n: string) =>
    `Exported the list ${withPhones ? "with numbers" : "without numbers"} (${plural(Number(n), "guest", "guests")})`,
  feedEventStatus: (s: string) => `The event is now ${s}`,
  feedEventEdited: "Event information updated",
  ago: (m: number) => (m < 1 ? "now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`),
};
