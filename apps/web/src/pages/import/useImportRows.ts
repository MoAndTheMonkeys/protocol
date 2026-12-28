import { useMemo } from "react";
import {
  applyLayout,
  chooseRows,
  classifyRows,
  detailIdOf,
  detailTarget,
  mapRow,
  nameKey,
  proposeRow,
  sharedTarget,
  summarize,
  type DetailDef,
  type SmartRow,
  type StatusWords,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel } from "../../details.tsx";
import type { useEvent, useGuests } from "../../lib/data.ts";
import { columnsToAsk, layoutOpts } from "./sheet.ts";
import type { useSheetDraft } from "./useSheetDraft.ts";

const NO_DETAILS: DetailDef[] = [];

export function useImportRows(
  { draft }: ReturnType<typeof useSheetDraft>,
  event: ReturnType<typeof useEvent>["data"],
  guests: ReturnType<typeof useGuests>["guests"],
  statusWords: StatusWords | undefined,
) {
  const { books, sheetIdx, layout, mapping, named, tidy, decisions } = draft ?? {};
  const grid = books?.[sheetIdx!]?.grid;
  const laid = useMemo(() => (grid && layout ? applyLayout(grid, layout, layoutOpts()) : null), [grid, layout]);
  const details = useMemo(() => [...(event?.details ?? NO_DETAILS), ...(named ?? NO_DETAILS)], [event, named]);
  const smartRows: SmartRow[] = useMemo(() => {
    if (!laid || !mapping || !event) return [];
    const ctx = { types: event.types, sessions: event.sessions, details, statusWords };
    return laid.rows.map((r) => proposeRow(mapRow(r.cells, mapping, r.row, ctx), tidy?.rows.get(r.row), r.cells, mapping, ctx));
  }, [laid, mapping, event, details, statusWords, tidy]);
  const rows = useMemo(
    () =>
      classifyRows(
        chooseRows(smartRows, (i) => decisions?.get(smartRows[i]!.base.row) ?? !smartRows[i]!.unclear),
        guests.map((g) => ({ id: g.id, nameKey: nameKey(g.name), phone: g.phone })),
      ),
    [smartRows, decisions, guests],
  );
  const summary = useMemo(() => summarize(rows), [rows]);
  const asked = useMemo(() => (laid ? columnsToAsk(laid) : []), [laid]);

  const targets = new Set(Object.values(mapping ?? {}));
  const mapped = details.filter((d) => targets.has(detailTarget(d.id)));
  const detailColumns = Object.fromEntries(
    Object.entries(mapping ?? {}).flatMap(([h, v]) => {
      const id = detailIdOf(v);
      return id === null ? [] : [[h, id]];
    }),
  );
  const shared = sharedTarget(Object.keys(detailColumns), detailColumns);
  const sharedDetail = shared && details.find((d) => d.id === shared.id);

  return {
    laid,
    asked,
    rows,
    summary,
    review: smartRows.filter((r) => r.changes.length),
    accepted: (r: SmartRow) => decisions?.get(r.base.row) ?? !r.unclear,
    mapped,
    choices: details.filter((d) => d.show.import || named?.includes(d) || mapped.includes(d)),
    missingRequired: details.filter((d) => d.required && !mapped.includes(d)),
    clash: shared && t.commitClash(sharedDetail ? detailLabel(sharedDetail) : "", shared.refs),
  };
}
