import { STATUSES, statusWord, type Status, type StatusWords } from "@protocol/domain";
import { t } from "../strings.ts";
import { isEn } from "./i18n.ts";

let words: StatusWords = {};
let tentativeOn = true;

export function setOrgWords(w: StatusWords | null | undefined, tentative: boolean | undefined) {
  words = w ?? {};
  tentativeOn = tentative ?? true;
}

export const statusLabel = (s: Status) => (isEn ? t.status[s] : statusWord(s, words, t.status));

export const statusChoices = (current?: Status): Status[] =>
  STATUSES.filter((s) => s !== "tentative" || tentativeOn || current === "tentative");
