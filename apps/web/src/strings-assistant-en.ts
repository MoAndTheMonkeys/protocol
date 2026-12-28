import type { assistantAr } from "./strings-assistant.ts";

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

export const assistantEn: typeof assistantAr = {
  assistantTitle: "Assistant: suggest guests",
  assistantSub: "Searches public sources and suggests names, each with its source. Nobody is added before you approve.",
  assistantRequest: "Who would you like to invite?",
  assistantExamples: [
    "The board members of our city's chamber of commerce",
    "The presidents of public universities",
    "The chief executives of the largest banks",
  ],
  assistantAsk: "Search and suggest",
  assistantWorking: "The assistant is searching sources. This can take a minute.",
  assistantFound: (n: number) =>
    n === 0 ? "The assistant found no documented names" : `The assistant found ${plural(n, "name", "names")}. Choose whom to add:`,
  assistantAdd: (n: number) => `Add ${plural(n, "guest", "guests")} to the list`,
  assistantSource: "Source",
  assistantOff: "The assistant is off for this organisation. The organisation admin turns it on in Settings, under Your look.",
  assistantUnavailable: "The assistant is not available now. Add guests by hand.",
  assistantMonthlyCap:
    "The assistant reached this organisation's monthly spending limit. It returns on the first of next month. Add guests by hand.",
  assistantDailyCap: "The assistant reached its daily request limit. Try tomorrow or add guests by hand.",
  assistantOnList: "Already on the list",
  assistantAddFailed: (n: number) => `Could not save ${plural(n, "guest", "guests")}. Press add again.`,
  assistantNoContact: "The assistant adds no numbers or email. The team adds them after checking.",
  assistantDetailsTitle: "Required details in this event",
  assistantDetailsSub: "Choose their values for everyone you add now. You can change them for each guest after.",
  assistantDetailsMissing: (labels: string) => `Fill in before adding: ${labels}`,
};
