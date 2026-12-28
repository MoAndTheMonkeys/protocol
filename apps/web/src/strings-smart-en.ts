import { firstStrongIsolate as iso } from "@protocol/domain";
import type { smartAr } from "./strings-smart.ts";

const quotedEn = (cols: string[]) => {
  const q = cols.map((c) => `"${iso(c)}"`);
  return q.length <= 1 ? q.join("") : `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}`;
};

const rowsEn = (n: number) => (n === 1 ? "1 row" : `${n} rows`);
const dupWhatEn = (by: readonly string[]) => (by.length > 1 ? "Same name and phone" : by[0] === "phone" ? "Same phone" : "Same name");

export const smartEn: typeof smartAr = {
  importAiSwitch: "AI for imports",
  importAiSwitchHint: "Suggests the column mapping and tidies the rows of messy sheets. Nothing is saved before you review it.",
  importAiWhatTitle: "What leaves the app, and where it goes",
  importAiWhat: [
    "To map columns: the column headers and at most five rows with every column as written: names, positions, notes and the rest. A row can hold more than one guest, and a title line or a section title counts as a row. The names of your categories, sessions and guest details go too, with the first 20 choices of each detail.",
    "To tidy rows: the text of the rows you tidy only, that is names, titles, positions, entities, categories, sessions, seats and notes, the section title a row sits under, and any other column that mixes these in. The names of your categories and sessions go with them.",
    "Only emails and numbers of nine digits or more, phone numbers among them, are hidden before sending.",
    "It goes to Anthropic's Claude service, which runs outside Saudi Arabia. Under the Personal Data Protection Law this is a transfer of personal data abroad: do not turn it on before your organisation approves in writing.",
    "Every use is logged with its cost and counts toward the assistant's monthly spending cap.",
  ],
  smartReading: "AI is reading the sheet's layout",
  smartMapped: (headerRow, sections) =>
    `AI set the mapping: headers in row ${headerRow}${sections ? "; section titles became the category of the rows under them" : ""}. Check the mapping before you go on.`,
  smartUseRules: "Back to the usual mapping",
  smartSection: "Section",
  smartTidying: (done, total) => `Tidying ${done} of ${total}`,
  smartReviewTitle: "AI suggestions",
  smartReviewSub: (changed, total) =>
    changed
      ? `Changes suggested for ${rowsEn(changed)} of ${total}. Accept or reject each row; the preview follows your choice.`
      : `No changes suggested for ${total}.`,
  smartAcceptAll: "Accept all",
  smartRejectAll: "Reject all",
  smartAccepted: "Accepted",
  smartRejected: "Rejected",
  smartRow: (n) => `Row ${n}`,
  smartOld: "As in the sheet",
  smartNew: "Suggestion",
  smartChange: {
    honorific: "Title",
    name: "Name",
    position: "Position",
    entity: "Entity",
    category: "Category",
    session: "Session",
    seats: "Seats",
    notes: "Notes",
    split: "Two people in one cell",
    not_a_guest: "Not a guest",
    unclear: "Not sure",
  },
  smartReason: {
    two_people: "Two people in the cell",
    no_name: "No clear name",
    not_a_guest: "Not a guest row",
    category: "Category unclear",
    seats: "Count unclear",
    name: "Name unclear",
    other: "",
  },
  smartGuarded: "The app refused part of the suggestion because the row does not hold it.",
  smartNoAnswer: "No suggestion arrived for this row, so it stays as the rules read it.",
  smartKept: "The row stays as in the sheet. Delete it after the import if it is not a guest.",
  smartCost: (usd) => `AI cost for this sheet: ${usd}`,
  smartDownload: "Download the tidied sheet in our template",
  smartFileName: "guest-list-tidied.xlsx",
  smartFallback: {
    import_ai_off: "AI for imports is off for your organisation, so the usual mapping is shown.",
    not_configured: "AI is not available now, so the usual mapping is shown.",
    rate_limited: "Too many requests in a short time. Try again in a few minutes; the usual mapping is shown now.",
    monthly_cap: "Your organisation reached its monthly AI spending cap, so the usual mapping is shown until next month.",
    timeout: "AI took too long to answer, so the usual mapping is shown.",
    refused: "AI declined this sheet, so the usual mapping is shown.",
    no_answer: "No usable answer came back from AI, so the usual mapping is shown.",
    upstream: "The AI service is not available now, so the usual mapping is shown.",
    bad_request: "This sheet could not be sent to AI, so the usual mapping is shown.",
    event_closed: "The event is closed, so nothing can be imported into it.",
    generic: "AI could not be reached, so the usual mapping is shown.",
  },
  smartTidyStopped: (n) => `Tidying stopped after ${rowsEn(n)}. The other rows stay as the rules read them.`,

  aiRead: "Read the sheet with AI",
  aiReadHint: (n) =>
    `Finds the header row and the columns, splits titles and positions from names, splits a cell with two people, and tidies ${rowsEn(n)}. You review every change before the import.`,
  aiReadOff: "Reading the sheet with AI is off for your organisation.",
  aiReadOffAdmin:
    "It finds the headers and columns and tidies names and titles. You review every change before the import. It sends the text of the sheet's rows (names, titles, positions, entities, notes and the other columns), with only emails and numbers of nine digits or more hidden, to Anthropic's Claude service outside Saudi Arabia. Under the Personal Data Protection Law this is a transfer of personal data abroad, so do not turn it on before your organisation approves in writing.",
  aiReadTurnOn: "Turn it on under Your look",
  aiReadOffOther: "Your admin can turn it on in Settings, under Your look.",

  importCancelTitle: "Cancel the import?",
  importCancelBody: "This file and your choices in it are dropped, and you go back to the guest list. Nothing is saved yet.",
  importCancelReading: "AI stops reading the sheet, and nothing more is sent to it after you cancel.",
  importCancelConfirm: "Cancel the import",
  importCancelKeep: "Keep importing",

  previewMore: (step, left) => `Show ${step} more ${step === 1 ? "row" : "rows"} (${left} left)`,
  previewShowing: (shown, total) => `Showing ${shown} of ${total}. The counts and the import cover every row.`,
  answersPreviewShowing: (shown, total) => `Showing ${shown} of ${total}. The counts cover every row; only ticked conflicts change.`,
  dupSameRow: (by, row) => `${dupWhatEn(by)} as row ${row} of this file`,
  dupSameGuest: (by, name) => `${dupWhatEn(by)} as a guest already in the list: ${name}`,

  nameNew: "New detail named…",
  nameNewLocked: "New detail named… (admins only)",
  nameNewLoading: "New detail named… (guest details loading)",
  nameNewFull: (max) => `New detail named… (${max} at most)`,
  nameNewLibraryFull: "Existing detail by name… (guest details are full)",
  nameNewLoadFailed: "New detail named… (guest details did not load)",
  nameWhyLocked: "Only an admin can name a new detail for a column, because it joins the whole organisation's guest details.",
  nameWhyLoading: "Naming a new detail is available once the guest details have loaded.",
  nameWhyFull: (max) =>
    `This import reached the limit of ${max} ${max === 1 ? "named detail" : "named details"}. Map the other columns to existing details or ignore them.`,
  nameWhyLibraryFull: (max) =>
    `Your organisation's guest details reach ${max} with those named here, which is the limit. A column can still take an existing detail by its name; no new detail can be added.`,
  nameWhyLoadFailed: "The guest details could not be loaded, so a new detail cannot be named now.",
  nameTitle: "A new detail from this column",
  nameLabel: "Detail name",
  nameHint:
    "It joins your organisation's guest details as plain text and shows in this event's list after the import. Change its kind or hide it in Settings. Nothing is saved before the import.",
  nameHintFull:
    "Your organisation's guest details are at their limit: enter an existing detail's name, and the column maps to it and shows in this event after the import. Nothing is saved before the import.",
  nameUse: "Map the column to it",
  nameEmpty: "Enter a name for the detail.",
  nameTooLong: (max) => `The name is longer than ${max} ${max === 1 ? "character" : "characters"}. Shorten it.`,
  nameFixed: (label, field) => `"${label}" is a fixed field's name (${field}). Choose it in the list or enter another name.`,
  nameTakenBy: (label, col) => `"${iso(label)}" already takes column "${iso(col)}". Enter another name.`,
  nameNeedsRoom: (label, max) =>
    `No guest detail is named "${iso(label)}", and the details are at their limit (${max}), so no new one can be added. Enter an existing detail's name, or map the column to something else.`,
  nameExisting: (label, kind) =>
    kind
      ? `"${label}" is already a guest detail (${kind}), so the column now maps to it. Values that do not fit it show in the preview and are not imported.`
      : `"${label}" is already a guest detail, so the column now maps to it.`,
  namedPending: (labels) => `Details to add to this event when you import: ${labels.map((l) => `"${iso(l)}"`).join(", ")}`,
  detailMisfit: (kind) => `Does not fit a ${kind.toLowerCase()} detail, so it is not imported.`,
  takenBy: (col) => `(column "${col}")`,
  namedAdded: (labels) => `Now guest details of this event: ${labels.map((l) => `"${iso(l)}"`).join(", ")}`,
  namedOff: "The guest details this import added are hidden for this event.",
  skippedDuplicate: (n) => `Skipped ${rowsEn(n)} because those guests are on the list now.`,
  skippedDetail: (n, label) => `Skipped ${rowsEn(n)} because a value of "${label}" does not fit its kind.`,
  skippedRequired: (n, label) => `Skipped ${rowsEn(n)} because "${label}" is required and has no value.`,
  skippedOther: (n) => `Skipped ${rowsEn(n)} that ${n === 1 ? "is" : "are"} not valid.`,
  skippedLongName: (n) => `Skipped ${rowsEn(n)} with names over the limit.`,
  readError: (failed, kept) =>
    kept
      ? `Could not read the file "${iso(failed)}". The import from "${iso(kept)}" is as it was.`
      : `Could not read the file "${iso(failed)}". Choose an Excel or CSV file.`,
  commitClash: (label, cols) =>
    cols.length < 2
      ? `Two columns of this file now land in one detail, "${iso(label)}". Map one of them to another detail or ignore it, then import.`
      : cols.length === 2
        ? `Columns ${quotedEn(cols)} now land in one detail, "${iso(label)}". Map one of them to another detail or ignore it, then import.`
        : `Columns ${quotedEn(cols)} now land in one detail, "${iso(label)}". Keep one of them in it and map the others elsewhere or ignore them, then import.`,
  commitRefused: {
    event_closed: "The event is closed, so nothing is imported into it.",
    import_conflict: "The guest details changed during the import. Press import again.",
    import_payload_changed: "This import ID belongs to a different submission. Review this preview and press Import again.",
    too_many_details:
      "Your organisation's guest details are at their limit, so no new detail can be added. Map the column to an existing detail or ignore it.",
    detail_unknown: "A detail you chose for a column is no longer in the guest details. Choose another for the column.",
    named_details_invalid: "The new details named here could not be used. Check the columns and try again.",
  },
};
