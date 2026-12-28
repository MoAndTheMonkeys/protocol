import { useEffect } from "react";
import {
  detailByLabel,
  detailTarget,
  draftNamedDetail,
  heldBy,
  MAX_DETAIL_LABEL,
  MAX_DETAILS_PER_ORG,
  MAX_NAMED_DETAILS,
  NAMED_DETAIL_PREFIX,
  readNamedLabel,
  type DetailDef,
  type MapTarget,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel } from "../../details.tsx";
import { useLibrary } from "../../lib/data.ts";
import { isDraft } from "./sheet.ts";
import type { useSheetDraft } from "./useSheetDraft.ts";

type NameLimit = "locked" | "failed" | "loading" | "full" | "libraryFull";
const NAME_LIMITS: Record<NameLimit, { option: () => string; why: () => string; shown: boolean; off: boolean }> = {
  locked: { option: () => t.nameNewLocked, why: () => t.nameWhyLocked, shown: false, off: true },
  failed: { option: () => t.nameNewLoadFailed, why: () => t.nameWhyLoadFailed, shown: true, off: true },
  loading: { option: () => t.nameNewLoading, why: () => t.nameWhyLoading, shown: false, off: true },
  full: { option: () => t.nameNewFull(MAX_NAMED_DETAILS), why: () => t.nameWhyFull(MAX_NAMED_DETAILS), shown: true, off: true },
  libraryFull: { option: () => t.nameNewLibraryFull, why: () => t.nameWhyLibraryFull(MAX_DETAILS_PER_ORG), shown: true, off: false },
};
type Hit = { def: DetailDef; from: "event" | "named" | "library" | "new" };
const existingNote = (d: DetailDef) => t.nameExisting(detailLabel(d), d.kind === "text" ? null : t.detailKind[d.kind]);

export function useNaming(sheet: ReturnType<typeof useSheetDraft>, eventDetails: DetailDef[], admin: boolean) {
  const library = useLibrary(admin);
  const { draft, patch } = sheet;
  const named = draft?.named ?? [];
  const mapping = draft?.mapping ?? {};
  const inUse = named.filter((d) => Object.values(mapping).includes(detailTarget(d.id)));
  const libraryFull = Boolean(library.data && library.data.details.length + inUse.filter(isDraft).length >= MAX_DETAILS_PER_ORG);

  const limitNow = (): NameLimit | null => {
    if (!admin) return "locked";
    if (!library.data) return library.isError ? "failed" : "loading";
    if (inUse.length >= MAX_NAMED_DETAILS) return "full";
    return libraryFull ? "libraryFull" : null;
  };
  const limit = limitNow();
  const words = limit && NAME_LIMITS[limit];

  const libraryDetails = library.data?.details;
  const drafted = draft?.named;
  useEffect(() => {
    if (!libraryDetails || !drafted) return;
    const hits = new Map(
      drafted.filter(isDraft).flatMap((d) => {
        const real = detailByLabel(d.labelAr, libraryDetails);
        return real ? [[d.id, real] as const] : [];
      }),
    );
    if (!hits.size) return;
    const swap = new Map<string, MapTarget>([...hits].map(([id, real]) => [detailTarget(id), detailTarget(real.id)]));
    patch((d) => ({
      named: d.named.map((x) => hits.get(x.id) ?? x).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i),
      mapping: Object.fromEntries(Object.entries(d.mapping).map(([h, v]) => [h, swap.get(v) ?? v])),
      nameNote: existingNote([...hits.values()][0]!),
    }));
  }, [libraryDetails, drafted, patch]);

  function find(label: string): Hit {
    const known: [Hit["from"], DetailDef[]][] = [
      ["event", eventDetails],
      ["named", named],
      ["library", libraryDetails ?? []],
    ];
    for (const [from, defs] of known) {
      const def = detailByLabel(label, defs);
      if (def) return { def, from };
    }
    const id = `${NAMED_DETAIL_PREFIX}${named.length + 1}`;
    return { def: draftNamedDetail(id, label, eventDetails.length + named.length), from: "new" };
  }

  function nameColumn(header: string, raw: string): string | null {
    const read = readNamedLabel(raw);
    if (!read.ok) {
      if (read.error === "label_too_long") return t.nameTooLong(MAX_DETAIL_LABEL);
      if (read.error === "label_fixed_field") return t.nameFixed(raw.trim(), t.field[read.field!]!);
      return t.nameEmpty;
    }
    const { def, from } = find(read.label);
    if (from === "new" && libraryFull) return t.nameNeedsRoom(read.label, MAX_DETAILS_PER_ORG);
    const other = heldBy(mapping, detailTarget(def.id), header);
    if (other !== undefined) return t.nameTakenBy(read.label, other);
    sheet.setColumn(header, detailTarget(def.id), {
      named: from === "library" || from === "new" ? def : undefined,
      nameNote: isDraft(def) ? undefined : existingNote(def),
    });
    return null;
  }

  return {
    inUse,
    libraryFull,
    option: words ? words.option() : t.nameNew,
    off: Boolean(words?.off),
    why: words && { text: words.why(), shown: words.shown, retry: limit === "failed" },
    reload: () => void library.refetch(),
    nameColumn,
  };
}
