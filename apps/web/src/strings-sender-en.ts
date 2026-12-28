import type { senderAr } from "./strings-sender.ts";

const en = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const guestsEn = (n: number) => en(n, "guest", "guests");

export const senderEn: typeof senderAr = {
  sndCardTitle: "Through an outside sender",
  sndCardSub: "Export the chosen guests as a sheet for the SMS company you work with, then import the answers sheet it sends back.",
  sndInFile: (n) => `In the sheet: ${n}`,
  sndNoPhone: (n) => `${guestsEn(n)} without a usable mobile number`,
  sndStopped: (n) => `${guestsEn(n)} asked to stop messages`,
  sndLinks: "Add each guest's own answer link",
  sndLinksHint:
    "The guest answers from their link and the status changes by itself. Links are new for each export and can be withdrawn from the guest's page.",
  sndLinksWarn: "Check that your sender allows links in text messages.",
  sndLang: "Language of the headers and the message",
  sndLangAr: "العربية",
  sndLangEn: "English",
  sndDownload: (n) => `Download the sender's sheet (${n === 0 ? "no guests" : guestsEn(n)})`,
  sndDownloading: "Exporting",
  sndDownloaded: (n) => `Sender's sheet exported: ${guestsEn(n)}`,
  sndLogged: "The export is logged like a phone export.",
  sndExportsTitle: "Sheets for the sender",
  sndPreparedNote:
    "Making the sheet is not sending it: its guests do not count as invited and their reminders do not start until you confirm it was handed to the sender.",
  sndHandoffState: {
    prepared: "Prepared, not handed over yet",
    handed_off: "Handed to the sender",
    cancelled: "Export cancelled",
  },
  sndHandoffWhen: (when, who) => `${when}${who ? `, ${who}` : ""}`,
  sndAnswersCameBack: (answered, waiting) =>
    `An answer came back from ${guestsEn(answered)} of this sheet, so their invitation counts. For the other ${guestsEn(waiting)}: confirm the handoff, or cancel their invitation.`,
  sndCancelKept: (kept) => `The invitation of ${guestsEn(kept)} stays: their answer came back before the cancel.`,
  sndHandOff: "Handed to the sender",
  sndCancelExport: "Cancel this export",
  sndCancelTheRest: "Cancel the other invitations",
  sndHandedOffToast: "The handoff to the sender is recorded",
  sndExportCancelledToast: (removed, kept) =>
    kept
      ? `Cancelled for ${guestsEn(removed)}, and their answer links no longer work. The invitation of ${guestsEn(kept)} stays: their answer came back.`
      : "The export is cancelled and its answer links no longer work",
  sndHandoffError: {
    export_handed_off: "Nothing is left to cancel in this sheet: it was handed to the sender, or answers came back from all of its guests.",
    export_cancelled: "This export was already cancelled.",
    event_closed: "The event is closed: the export cannot change.",
    not_found: "We could not find this export.",
    forbidden: "This is for the organisation admin and the event manager.",
  },
  sndImportLink: "Import the sender's answers",
  sndExportError: {
    event_closed: "The event is closed: no invitation export.",
    nobody_to_export: "Nobody chosen has a usable number and still accepts messages.",
    rate_limited: "Too many exports in a minute. Wait a moment and try again.",
    forbidden: "Only admins and event managers export.",
    guests_invalid: "Choose guests to export.",
  },
  sndHeaders: {
    phone: "Mobile",
    honorific: "Title",
    name: "Name",
    category: "Category",
    session: "Session",
    seats: "Seats",
    message: "Message",
    link: "Answer link",
  },
  sndSheetName: "Guests",

  sndTitle: "Answers from the outside sender",
  sndSub:
    "Upload the sheet your sender returned. Each row is matched to the event's guest by mobile, then by name; the answer is read; every change shows before anything is saved.",
  sndChoose: "Choose the answers sheet",
  sndFileHint: "Excel or CSV",
  sndSheet: "Sheet",
  sndSteps: ["The sheet", "Columns", "Review and save"],
  sndOther: "Another sheet",
  sndMapTitle: "Columns",
  sndMapSub: "We guessed what each column holds from its header. Correct anything wrong.",
  sndField: { phone: "Mobile", name: "Name", answer: "Answer", delivery: "Delivery state", ignore: "Ignore" },
  sndPreviewTitle: "Preview",
  sndRowsRead: (n) => `${en(n, "row", "rows")} read`,
  sndGroup: {
    change: "Will change",
    conflict: "Conflict",
    unclear: "Unclear",
    already: "Already so",
    no_answer: "No answer yet",
    not_found: "Not found",
  },
  sndGroupHint: {
    change: "These statuses change when you save.",
    conflict: "Someone changed the status after the sheet was exported. It changes only if you tick the row.",
    unclear: "An answer we cannot read, or a message that did not arrive: the status stays, and the guest is marked “Needs a call”.",
    already: "The status is already what the sheet says.",
    no_answer: "No answer in the sheet, so nothing changes.",
    not_found: "No guest in this event with this mobile or name. Nothing changes.",
  },
  sndReason: {
    no_match: "No guest with this mobile or name",
    ambiguous: "More than one guest with this mobile or name",
    no_phone_or_name: "The row has no mobile and no name",
    unclear_answer: "Answer not understood",
    delivery_failed: "The message did not arrive",
    answers_differ: "Rows for the same guest disagree",
    changed_after_export: "Status changed after the export",
    decided_without_export: "Status already decided and no export before the sheet",
    repeated: "Repeated row for the same guest",
  },
  sndRow: (n) => `Row ${n}`,
  sndPhoneTail: (d) => `mobile ending ${d}`,
  sndInSheet: (name) => `In the sheet: ${name}`,
  sndAnswerWas: (a) => `Answer: "${a}"`,
  sndFromTo: (a, b) => `from ${a} to ${b}`,
  sndChangedBy: (who, when) => `changed by ${who} ${when}`,
  sndFlagNote: "Will be marked “Needs a call”",
  sndAlreadyFlagged: "Already marked “Needs a call”",
  sndTick: "Take the sender's answer",
  sndTickAll: (n) => `Take every conflict (${n})`,
  sndCommit: (n, f) => `Save: ${[n ? en(n, "change", "changes") : "", f ? `${guestsEn(f)} to call` : ""].filter(Boolean).join(", ")}`,
  sndNothing: "Nothing changes with this sheet.",
  sndDoneTitle: "Answers saved",
  sndDone: (n, f) =>
    n && f
      ? `${guestsEn(n)} changed status; ${guestsEn(f)} marked “Needs a call”.`
      : n
        ? `${guestsEn(n)} changed status.`
        : f
          ? `${guestsEn(f)} marked “Needs a call”.`
          : "No one's status changed.",
  sndStale: (n) => `${guestsEn(n)} did not change: someone edited them while saving.`,
  sndUnticked: (n) => `Kept the existing values for ${en(n, "unticked conflict", "unticked conflicts")}.`,
  sndUndo: "Undo this import",
  sndUndone: (r, u, k) =>
    `${r && u ? `${guestsEn(r)} back to their status; the call mark lifted from ${guestsEn(u)}.` : r ? `${guestsEn(r)} back to their status.` : u ? `The call mark lifted from ${guestsEn(u)}.` : "Nothing changed."}${k ? ` ${guestsEn(k)} kept as the team changed them after the import.` : ""}`,
  sndAlreadyUndone: "This import was already undone.",
  sndUndoFailed: "Could not undo. Try again.",
  sndLastExport: (when, who) =>
    `Last export for the sender: ${when}${who ? `, ${who}` : ""}. What the team or the guest changed after a guest's first export changes only with your tick.`,
  sndNoExport: "No sender export from Protocol for this event, so a confirmed or declined status changes only with your tick.",
  sndClosed: "The event is closed: answers are read only.",
  sndToGuests: "Guest list",
  sndToInvitations: "Invitations",
  sndHistory: "Earlier answer imports",
  sndHistoryLine: (n, f) =>
    [n ? `${guestsEn(n)} changed` : "", f ? `${guestsEn(f)} to call` : ""].filter(Boolean).join(", ") || "No changes",
  sndUndoneTag: "Undone",
  sndSaveUnverified: "Could not verify the save. Select Save again to check or retry.",
  sndError: {
    rows_required: "The sheet has no rows.",
    too_many_rows: "The sheet has more than 3,000 rows.",
    mapping_invalid: "Could not read the columns.",
    answer_column_required: "Choose the answer or the delivery state column.",
    match_column_required: "Choose the mobile or the name column.",
    event_closed: "The event is closed: answers are read only.",
    rate_limited: "Too many requests in a minute. Wait a moment and try again.",
    nothing_to_change: "Nothing changes with this sheet.",
    preview_changed: "The answers preview changed. Review it again before saving.",
    not_found: "The event or the import was not found.",
    read: "Could not read the file. Try an Excel or CSV file.",
  },

  sndWordsTitle: "Answer words",
  sndWordsSub:
    "Words your organisation counts as a confirmation or a decline, on top of the usual ones (confirmed, yes, declined, no and others) and your status words.",
  sndWordsConfirm: "Count as confirmed",
  sndWordsDecline: "Count as declined",
  sndWordsNone: "No added words",
  sndWordsAdd: "Add",
  sndWordsPlaceholder: "A word or phrase",
  sndWordsSaved: "Words saved; the preview was read again.",
  sndWordsAdminOnly: "An admin adds words.",
  sndWordsError: {
    words_in_both: "The same word cannot be both a confirmation and a decline.",
    words_too_many: "At most thirty words of each kind.",
  },
  sndTeach: (w) => `Count "${w}" as:`,
  sndTeachConfirm: "Confirmed",
  sndTeachDecline: "Declined",
  sndRemoveWord: (w) => `Remove "${w}"`,

  feedSenderExport: (withLinks, n) =>
    `Exported the sender's sheet ${withLinks ? "with answer links" : "without links"} (${guestsEn(Number(n))})`,
  feedSenderHandoff: (n) => `Sender's sheet handed to the sender (${guestsEn(Number(n))})`,
  feedSenderCancel: (n) => `Sender's sheet export cancelled (${guestsEn(Number(n))})`,
  feedAnswersImport: (n, f) =>
    `Imported the sender's answers: ${[Number(n) ? `${n} changed` : "", Number(f) ? `${f} to call` : ""].filter(Boolean).join(", ") || "no changes"}`,
  feedAnswersImportUndo: (n) => `Undid an import of the sender's answers${Number(n) ? ` (${en(Number(n), "change", "changes")})` : ""}`,
  feedNeedsCall: (g) => `${g} needs a call`,
};
