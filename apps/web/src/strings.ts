import type { ar } from "./strings-ar.ts";
import type { assistantAr } from "./strings-assistant.ts";
import type { autoAr } from "./strings-auto.ts";
import type { channelsAr } from "./strings-channels.ts";
import type { consoleAr } from "./strings-console.ts";
import type { dashboardAr } from "./strings-dashboard.ts";
import type { importAr } from "./strings-import.ts";
import type { invitationsAr } from "./strings-invitations.ts";
import type { peopleAr } from "./strings-people.ts";
import type { platformAr } from "./strings-platform.ts";
import type { seatingAr } from "./strings-seating.ts";
import type { senderAr } from "./strings-sender.ts";
import type { setupAr } from "./strings-setup.ts";
import type { signinAr } from "./strings-signin.ts";
import type { smartAr } from "./strings-smart.ts";
import type { usersAr } from "./strings-users.ts";
import { lang } from "./lib/i18n.ts";

const en = lang === "en";
const WORDS = {
  assistant: () =>
    en ? import("./strings-assistant-en.ts").then((m) => m.assistantEn) : import("./strings-assistant.ts").then((m) => m.assistantAr),
  auto: () => (en ? import("./strings-auto-en.ts").then((m) => m.autoEn) : import("./strings-auto.ts").then((m) => m.autoAr)),
  channels: () =>
    en ? import("./strings-channels-en.ts").then((m) => m.channelsEn) : import("./strings-channels.ts").then((m) => m.channelsAr),
  console: () =>
    en ? import("./strings-console-en.ts").then((m) => m.consoleEn) : import("./strings-console.ts").then((m) => m.consoleAr),
  dashboard: () =>
    en ? import("./strings-dashboard-en.ts").then((m) => m.dashboardEn) : import("./strings-dashboard.ts").then((m) => m.dashboardAr),
  import: () => (en ? import("./strings-import-en.ts").then((m) => m.importEn) : import("./strings-import.ts").then((m) => m.importAr)),
  invitations: () =>
    en
      ? import("./strings-invitations-en.ts").then((m) => m.invitationsEn)
      : import("./strings-invitations.ts").then((m) => m.invitationsAr),
  people: () => (en ? import("./strings-people-en.ts").then((m) => m.peopleEn) : import("./strings-people.ts").then((m) => m.peopleAr)),
  platform: () =>
    en ? import("./strings-platform-en.ts").then((m) => m.platformEn) : import("./strings-platform.ts").then((m) => m.platformAr),
  seating: () =>
    en ? import("./strings-seating-en.ts").then((m) => m.seatingEn) : import("./strings-seating.ts").then((m) => m.seatingAr),
  sender: () => (en ? import("./strings-sender-en.ts").then((m) => m.senderEn) : import("./strings-sender.ts").then((m) => m.senderAr)),
  setup: () => (en ? import("./strings-setup-en.ts").then((m) => m.setupEn) : import("./strings-setup.ts").then((m) => m.setupAr)),
  signin: () => (en ? import("./strings-signin-en.ts").then((m) => m.signinEn) : import("./strings-signin.ts").then((m) => m.signinAr)),
  smart: () => (en ? import("./strings-smart-en.ts").then((m) => m.smartEn) : import("./strings-smart.ts").then((m) => m.smartAr)),
  users: () => (en ? import("./strings-users-en.ts").then((m) => m.usersEn) : import("./strings-users.ts").then((m) => m.usersAr)),
};
export type WordsUnit = keyof typeof WORDS;

export type Strings = typeof ar &
  typeof assistantAr &
  typeof autoAr &
  typeof channelsAr &
  typeof consoleAr &
  typeof dashboardAr &
  typeof importAr &
  typeof invitationsAr &
  typeof peopleAr &
  typeof platformAr &
  typeof seatingAr &
  typeof senderAr &
  typeof setupAr &
  typeof signinAr &
  typeof smartAr &
  typeof usersAr;

export const t = (en ? (await import("./strings-en.ts")).en : (await import("./strings-ar.ts")).ar) as Strings;

const asked = new Map<WordsUnit, Promise<void>>();
export function loadWords(units: readonly WordsUnit[]): Promise<void> {
  return Promise.all(
    units.map((unit) => {
      let loading = asked.get(unit);
      if (!loading) {
        loading = WORDS[unit]().then(
          (words) => void Object.assign(t, words),
          (error: unknown) => {
            asked.delete(unit);
            throw error;
          },
        );
        asked.set(unit, loading);
      }
      return loading;
    }),
  ).then(() => undefined);
}
