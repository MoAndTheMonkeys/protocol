import { RETRY_RULE, WA_HELD, type MessageView } from "@protocol/domain";

export type FailWords = {
  failReason: Record<string, string>;
  failOther: string;
  failHeldDue: string;
  failHeldQueued: string;
  failHeldRetried: string;
  failHeldAgain: string;
};

export function failReasonOf(words: FailWords, m: Pick<MessageView, "errorCode" | "auto" | "heldRetry">): string {
  const code = m.errorCode;
  if (!code) return words.failOther;
  if (code === WA_HELD) {
    if (m.auto === RETRY_RULE) return words.failHeldAgain;
    if (m.heldRetry === "due") return words.failHeldDue;
    if (m.heldRetry === "queued") return words.failHeldQueued;
    if (m.heldRetry === "tried") return words.failHeldRetried;
  }
  return words.failReason[code] ?? words.failOther;
}
