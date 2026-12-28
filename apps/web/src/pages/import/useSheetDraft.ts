import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyLayout,
  mapSample,
  rulesUnsure,
  TIDY_BATCH,
  tidyColumns,
  tidyInput,
  type DetailDef,
  type Grid,
  type Layout,
  type MapTarget,
  type Mapping,
  type TidyRow,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import { readWorkbook, type Book } from "../../lib/guestImport.ts";
import { errCode, filledRows, hasCells, layoutOpts, rulesLayout, type LayoutState } from "./sheet.ts";

type Tidy = { run: number; rows: Map<number, TidyRow>; done: number; total: number; running: boolean; stopped: string | null };
type SheetDraft = {
  opened: number;
  fileName: string;
  books: Book[];
  sheetIdx: number;
  layout: LayoutState;
  mapping: Mapping;
  tidy: Tidy | null;
  decisions: Map<number, boolean>;
  touched: boolean;
  named: DetailDef[];
  nameNote: string | null;
  aiNote: string | null;
  costUsd: number;
};

const TIDY_BATCHES_AT_ONCE = 2;
const NOTHING_CHOSEN = { tidy: null, touched: false, named: [], nameNote: null, aiNote: null };
export const aiLine = (code: string) => (code === "event_closed" ? t.closedAttempt : (t.smartFallback[code] ?? t.smartFallback.generic!));

export function useSheetDraft({
  eventId,
  closed,
  details,
  aiReady,
  onChange,
}: {
  eventId: string;
  closed: boolean;
  details: DetailDef[];
  aiReady: boolean | undefined;
  onChange: () => void;
}) {
  const [draft, setDraft] = useState<SheetDraft | null>(null);
  const [reading, setReading] = useState(false);
  const [laying, setLaying] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const closedNow = useRef(closed);
  closedNow.current = closed;
  const pickedFile = useRef(0);
  const opened = useRef(0);
  const run = useRef<{ id: number; ctrl: AbortController | null }>({ id: 0, ctrl: null });
  const aiReadyNow = useRef(aiReady);
  aiReadyNow.current = aiReady;
  const unasked = useRef<{ run: number; grid: Grid } | null>(null);
  useEffect(() => () => run.current.ctrl?.abort(), []);
  useEffect(() => {
    if (closed) run.current.ctrl?.abort();
  }, [closed]);

  const patch = useCallback(
    (part: Partial<SheetDraft> | ((d: SheetDraft) => Partial<SheetDraft>)) =>
      setDraft((d) => d && { ...d, ...(typeof part === "function" ? part(d) : part) }),
    [],
  );
  const change = (part: Parameters<typeof patch>[0]) => {
    onChange();
    setReadError(null);
    patch(part);
  };
  const drop = useCallback(() => setDraft(null), []);

  function endRun() {
    run.current.ctrl?.abort();
    run.current = { id: run.current.id + 1, ctrl: null };
    setLaying(false);
  }

  function beginRun(): AbortSignal {
    run.current.ctrl?.abort();
    const ctrl = new AbortController();
    run.current = { id: run.current.id + 1, ctrl };
    return ctrl.signal;
  }

  function takeLayout(layout: LayoutState, grid: Grid, more: Partial<SheetDraft> = {}): Mapping {
    const { mapping } = applyLayout(grid, layout, layoutOpts());
    change({ layout, mapping, tidy: null, decisions: new Map(), ...more });
    return mapping;
  }

  function openSheet(books: Book[], sheetIdx: number, fileName: string, costUsd: number) {
    endRun();
    onChange();
    setReadError(null);
    const { grid } = books[sheetIdx]!;
    const layout = rulesLayout(
      grid,
      details.filter((d) => d.show.import),
    );
    const sheet = applyLayout(grid, layout, layoutOpts());
    setDraft({
      ...NOTHING_CHOSEN,
      opened: ++opened.current,
      books,
      sheetIdx,
      fileName,
      costUsd,
      layout,
      mapping: sheet.mapping,
      decisions: new Map(),
    });
    const unsure = rulesUnsure(sheet, { requiredDetailIds: details.filter((d) => d.required).map((d) => d.id) });
    unasked.current = unsure.length ? { run: run.current.id, grid } : null;
    askAiOnceKnown();
  }

  function askAiOnceKnown() {
    const waiting = unasked.current;
    if (!waiting || aiReadyNow.current === undefined) return;
    unasked.current = null;
    if (aiReadyNow.current && !closedNow.current && waiting.run === run.current.id) void layWithAi(waiting.grid, beginRun());
  }
  const ask = useRef(askAiOnceKnown);
  ask.current = askAiOnceKnown;
  useEffect(() => ask.current(), [aiReady]);

  async function read(file: File) {
    const picked = ++pickedFile.current;
    setReading(true);
    const books = await readWorkbook(file).catch(() => null);
    if (picked !== pickedFile.current) return;
    setReading(false);
    if (!books || !hasCells(books)) return setReadError(t.readError(file.name, latest.current?.fileName ?? null));
    const firstWithRows = books.findIndex((b) => filledRows(b.grid) > 1);
    openSheet(books, Math.max(0, firstWithRows), file.name, 0);
  }

  function setColumn(header: string, target: MapTarget, more: { named?: DetailDef; nameNote?: string } = {}) {
    run.current = { ...run.current, id: run.current.id + 1 };
    change((d) => ({
      mapping: { ...d.mapping, [header]: target },
      named: more.named ? [...d.named, more.named] : d.named,
      nameNote: more.nameNote ?? null,
      touched: true,
      tidy: null,
      decisions: new Map(),
    }));
  }

  async function layWithAi(grid: Grid, signal: AbortSignal): Promise<{ layout: LayoutState; mapping: Mapping } | null> {
    const id = run.current.id;
    setLaying(true);
    patch({ aiNote: null });
    try {
      const r = await api<{ layout: Layout; costUsd: number }>(`/api/events/${eventId}/smart-import/map`, {
        method: "POST",
        body: mapSample(grid),
        signal,
      });
      if (signal.aborted) return null;
      patch((d) => ({ costUsd: d.costUsd + (r.costUsd ?? 0) }));
      if (run.current.id !== id) return latest.current;
      const layout: LayoutState = { source: "ai", ...r.layout };
      return { layout, mapping: takeLayout(layout, grid) };
    } catch (e) {
      if (!signal.aborted && run.current.id === id) patch({ aiNote: aiLine(errCode(e)) });
      return null;
    } finally {
      if (run.current.ctrl?.signal === signal) setLaying(false);
    }
  }

  async function tidyWithAi(grid: Grid, layout: LayoutState, mapping: Mapping, signal: AbortSignal) {
    const id = run.current.id;
    const current = () => !signal.aborted && run.current.id === id;
    const { headers, rows } = applyLayout(grid, layout, layoutOpts());
    const alsoHeaders = Object.keys(layout.alsoHolds)
      .map((c) => headers[Number(c)])
      .filter((h): h is string => Boolean(h));
    const got = new Map<number, TidyRow>();
    let done = 0;
    let stopped: string | null = null;
    const progress = (running: boolean) => ({ run: id, rows: new Map(got), done, total: rows.length, running, stopped });
    patch({ tidy: progress(true), decisions: new Map(), aiNote: null });
    const batches: (typeof rows)[] = [];
    for (let i = 0; i < rows.length; i += TIDY_BATCH) batches.push(rows.slice(i, i + TIDY_BATCH));
    try {
      for (let i = 0; i < batches.length && !stopped; i += TIDY_BATCHES_AT_ONCE) {
        if (!current()) return;
        const together = batches.slice(i, i + TIDY_BATCHES_AT_ONCE);
        const results = await Promise.allSettled(
          together.map((batch) => {
            const sent = tidyInput(batch, mapping, alsoHeaders);
            return api<{ rows: TidyRow[]; costUsd: number }>(`/api/events/${eventId}/smart-import/tidy`, {
              method: "POST",
              body: { rows: sent, columns: tidyColumns(sent, mapping) },
              signal,
            });
          }),
        );
        if (!current()) return;
        let cost = 0;
        results.forEach((res, k) => {
          if (res.status === "fulfilled") {
            for (const r of res.value.rows) got.set(r.id, r);
            done += together[k]!.length;
            cost += res.value.costUsd ?? 0;
          } else stopped ??= errCode(res.reason);
        });
        patch((d) => ({ tidy: progress(true), costUsd: d.costUsd + cost }));
      }
      if (current()) patch({ tidy: progress(false) });
    } finally {
      patch((d) => ({ tidy: d.tidy?.run === id && d.tidy.running ? { ...d.tidy, running: false } : d.tidy }));
    }
  }

  async function readWithAi() {
    if (!draft || closed) return;
    setReadError(null);
    const { grid } = draft.books[draft.sheetIdx]!;
    const signal = beginRun();
    const laid = draft.layout.source === "rules" && !draft.touched ? await layWithAi(grid, signal) : draft;
    if (laid) await tidyWithAi(grid, laid.layout, laid.mapping, signal);
  }

  return {
    draft,
    reading,
    laying,
    aiBusy: laying || Boolean(draft?.tidy?.running),
    readError,
    patch,
    read,
    readWithAi,
    setColumn,
    drop,
    stop: endRun,
    openSheet: (sheetIdx: number) => draft && openSheet(draft.books, sheetIdx, draft.fileName, draft.costUsd),
    backToRules: (known: DetailDef[]) => {
      if (!draft) return;
      endRun();
      const { grid } = draft.books[draft.sheetIdx]!;
      takeLayout(rulesLayout(grid, known), grid, { touched: false });
    },
    decide: (rows: number[], on: boolean) =>
      change((d) => ({ decisions: new Map([...d.decisions, ...rows.map((r) => [r, on] as const)]) })),
  };
}
