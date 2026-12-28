import { ar as arCore } from "../src/strings-ar.ts";
import { en as enCore } from "../src/strings-en.ts";
import type { Strings, WordsUnit } from "../src/strings.ts";
import { assistantAr } from "../src/strings-assistant.ts";
import { assistantEn } from "../src/strings-assistant-en.ts";
import { autoAr } from "../src/strings-auto.ts";
import { autoEn } from "../src/strings-auto-en.ts";
import { channelsAr } from "../src/strings-channels.ts";
import { channelsEn } from "../src/strings-channels-en.ts";
import { consoleAr } from "../src/strings-console.ts";
import { consoleEn } from "../src/strings-console-en.ts";
import { dashboardAr } from "../src/strings-dashboard.ts";
import { dashboardEn } from "../src/strings-dashboard-en.ts";
import { importAr } from "../src/strings-import.ts";
import { importEn } from "../src/strings-import-en.ts";
import { invitationsAr } from "../src/strings-invitations.ts";
import { invitationsEn } from "../src/strings-invitations-en.ts";
import { peopleAr } from "../src/strings-people.ts";
import { peopleEn } from "../src/strings-people-en.ts";
import { platformAr } from "../src/strings-platform.ts";
import { platformEn } from "../src/strings-platform-en.ts";
import { seatingAr } from "../src/strings-seating.ts";
import { seatingEn } from "../src/strings-seating-en.ts";
import { senderAr } from "../src/strings-sender.ts";
import { senderEn } from "../src/strings-sender-en.ts";
import { setupAr } from "../src/strings-setup.ts";
import { setupEn } from "../src/strings-setup-en.ts";
import { signinAr } from "../src/strings-signin.ts";
import { signinEn } from "../src/strings-signin-en.ts";
import { smartAr } from "../src/strings-smart.ts";
import { smartEn } from "../src/strings-smart-en.ts";
import { usersAr } from "../src/strings-users.ts";
import { usersEn } from "../src/strings-users-en.ts";

export const unitWords = {
  ar: {
    assistant: assistantAr,
    auto: autoAr,
    channels: channelsAr,
    console: consoleAr,
    dashboard: dashboardAr,
    import: importAr,
    invitations: invitationsAr,
    people: peopleAr,
    platform: platformAr,
    seating: seatingAr,
    sender: senderAr,
    setup: setupAr,
    signin: signinAr,
    smart: smartAr,
    users: usersAr,
  },
  en: {
    assistant: assistantEn,
    auto: autoEn,
    channels: channelsEn,
    console: consoleEn,
    dashboard: dashboardEn,
    import: importEn,
    invitations: invitationsEn,
    people: peopleEn,
    platform: platformEn,
    seating: seatingEn,
    sender: senderEn,
    setup: setupEn,
    signin: signinEn,
    smart: smartEn,
    users: usersEn,
  },
} satisfies Record<"ar" | "en", Record<WordsUnit, object>>;

export const ALL_WORDS_UNITS = Object.keys(unitWords.ar) as WordsUnit[];

export const ar: Strings = Object.assign({}, arCore, ...Object.values(unitWords.ar));
export const en: Strings = Object.assign({}, enCore, ...Object.values(unitWords.en));

export async function wordsLoaded(): Promise<typeof import("../src/strings.ts")> {
  const strings = await import("../src/strings.ts");
  await strings.loadWords(ALL_WORDS_UNITS);
  return strings;
}
