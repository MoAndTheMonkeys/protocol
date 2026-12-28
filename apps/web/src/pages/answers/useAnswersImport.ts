import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  proposeSenderMapping,
  SENDER_GROUPS,
  type AnswerWords,
  type PlanRow,
  type SenderGroup,
  type SenderMapping,
  type SenderSummary,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { preloadSpreadsheetReader } from "../../lib/readSpreadsheet.ts";
import { readSheets, type SheetData } from "../../lib/sender.ts";

export type PreviewRow = PlanRow & {
  guestName: string | null;
  needsCall: boolean;
  changedAt: number | null;
  changedBy: string | null;
  changedVia: string | null;
};
type Preview = { previewToken: string; summary: SenderSummary; rows: PreviewRow[]; lastExport: { at: number; by: string | null } | null };
type PreviewRequest = { sheet: SheetData | undefined; mapping: SenderMapping; eventId: string; round: number };
type PreviewResult = { request: PreviewRequest } & ({ kind: "ready"; data: Preview } | { kind: "error"; message: string });
type Done = {
  importId: string;
  changed: number;
  flagged: number;
  staleSkipped: number;
  untickedConflicts: number;
  undoneAt: number | null;
};
type PastImport = {
  id: string;
  fileName: string | null;
  createdBy: string | null;
  createdAt: number;
  undoneAt: number | null;
  changed: number;
  flagged: number;
};
export type Undo = { kind: "undone"; id: string; text: string } | { kind: "refused"; id: string; code: string; refusedAt: number };

const errText = (e: unknown) => (e instanceof ApiError && t.sndError[e.code ?? ""]) || t.errorGeneric;
const COLUMN_CHANGE_PAUSE_MS = 250;

export function useAnswersImport(eventId: string, ready: boolean, mayWrite: (undo: Undo | null) => boolean) {
  const qc = useQueryClient();
  const refreshGuests = () => qc.refetchQueries({ queryKey: ["guests", eventId] });
  const [fileName, setFileName] = useState<string | null>(null);
  const [sheets, setSheets] = useState<SheetData[] | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<SenderMapping>({});
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [group, setGroup] = useState<SenderGroup | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [round, setRound] = useState(0);
  const pickedFile = useRef(0);
  const previewed = useRef<SheetData | null>(null);
  const attempt = useRef<{ jobId: string; submission: string } | null>(null);
  const open = mayWrite(undo);

  const importPath = `/api/events/${eventId}/answer-imports`;
  const words = useQuery({
    queryKey: ["answerWords"],
    queryFn: () => api<{ words: AnswerWords }>("/api/answer-words").then((r) => r.words),
  });
  const past = useQuery({
    queryKey: ["answerImports", eventId],
    queryFn: () => api<{ imports: PastImport[] }>(importPath).then((r) => r.imports),
  });
  const sheet = sheets?.[sheetIdx];
  const request = useMemo(() => ({ sheet, mapping, eventId, round }), [sheet, mapping, eventId, round]);
  const current = result?.request === request ? result : null;
  const preview = current?.kind === "ready" ? current.data : null;

  useEffect(() => {
    if (ready) preloadSpreadsheetReader();
  }, [ready]);

  useEffect(() => {
    const { sheet, mapping, eventId } = request;
    if (!sheet || !sheet.rows.length) return;
    const controller = new AbortController();
    const askPreview = async () => {
      previewed.current = sheet;
      try {
        const p = await api<Preview>(`/api/events/${eventId}/answer-imports/preview`, {
          method: "POST",
          body: { rows: sheet.rows, mapping },
          signal: controller.signal,
          compress: true,
        });
        if (controller.signal.aborted) return;
        setTicked(new Set());
        setResult({ request, kind: "ready", data: p });
        setGroup((g) => (g && p.summary[g] > 0 ? g : (SENDER_GROUPS.find((k) => p.summary[k] > 0) ?? null)));
      } catch (e) {
        if (!controller.signal.aborted) setResult({ request, kind: "error", message: errText(e) });
      }
    };
    const timer = setTimeout(() => void askPreview(), previewed.current === sheet ? COLUMN_CHANGE_PAUSE_MS : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [request]);

  const conflicts = (preview?.rows ?? []).filter((r) => r.group === "conflict");
  const willChange = (preview?.summary.change ?? 0) + conflicts.filter((r) => ticked.has(r.row)).length;
  const willFlag = (preview?.rows ?? []).filter((r) => r.flag && !r.needsCall).length;

  function showSheet(all: SheetData[], i: number) {
    setSheetIdx(i);
    setMapping(proposeSenderMapping(all[i]?.headers ?? []));
  }

  async function onFile(file: File | undefined) {
    if (!file || busy) return;
    attempt.current = null;
    const picked = ++pickedFile.current;
    setErr(null);
    setDone(null);
    setUndo(null);
    setResult(null);
    setTicked(new Set());
    setSheets(null);
    try {
      const s = await readSheets(file, t.columnN);
      if (picked !== pickedFile.current) return;
      const first = Math.max(
        0,
        s.findIndex((x) => x.rows.length > 0),
      );
      setSheets(s);
      showSheet(s, first);
      setFileName(file.name);
    } catch {
      if (picked === pickedFile.current) setErr(t.sndError.read!);
    }
  }

  async function commit() {
    if (!sheet || !preview || busy || !open || (willChange === 0 && willFlag === 0)) return;
    const body = { fileName, rows: sheet.rows, mapping, ticked: [...ticked], previewToken: preview.previewToken };
    const submission = JSON.stringify(body);
    const jobId = attempt.current?.submission === submission ? attempt.current.jobId : crypto.randomUUID();
    attempt.current = { jobId, submission };
    setBusy(true);
    setErr(null);
    let report: Done | undefined;
    try {
      const saved = await api<Done>(importPath, { method: "POST", body: { ...body, jobId }, eventId, compress: true });
      if (saved.importId !== jobId) throw new Error(t.sndSaveUnverified);
      report = saved;
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        setErr(errText(e));
        if (e.code === "preview_changed") setRound((n) => n + 1);
      } else {
        const saved = await api<{ report: Done | null }>(`${importPath}?jobId=${encodeURIComponent(jobId)}`).catch(() => null);
        if (saved?.report?.importId === jobId) report = saved.report;
        else setErr(t.sndSaveUnverified);
      }
    } finally {
      setBusy(false);
    }
    if (!report) return;
    setDone(report);
    void refreshGuests();
    void qc.invalidateQueries({ queryKey: ["answerImports", eventId] });
    void qc.invalidateQueries({ queryKey: ["messages", eventId] });
  }

  async function undoLanded(id: string) {
    const own = await api<{ report: Done | null }>(`${importPath}?jobId=${encodeURIComponent(id)}`).catch(() => null);
    if (own?.report?.importId === id) return own.report.undoneAt !== null;
    const list = await api<{ imports: { id: string; undoneAt: number | null }[] }>(importPath).catch(() => null);
    return Boolean(list?.imports.some((entry) => entry.id === id && entry.undoneAt !== null));
  }
  async function undoImport(id: string) {
    setBusy(true);
    try {
      const r = await api<{ restored: number; unflagged: number; kept: number }>(`/api/events/${eventId}/answer-imports/${id}/undo`, {
        method: "POST",
        body: {},
      });
      setUndo({ kind: "undone", id, text: t.sndUndone(r.restored, r.unflagged, r.kept) });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      const refused = e instanceof ApiError && e.status < 500;
      const landed = !refused && (await undoLanded(id));
      setUndo(landed ? { kind: "undone", id, text: t.sndUndoneTag } : { kind: "refused", id, code, refusedAt: Date.now() });
    } finally {
      setBusy(false);
      await refreshGuests();
      void qc.invalidateQueries({ queryKey: ["answerImports", eventId] });
    }
  }

  async function saveWords(next: AnswerWords) {
    try {
      const r = await api<{ words: AnswerWords }>("/api/answer-words", { method: "PUT", body: { words: next } });
      qc.setQueryData(["answerWords"], r.words);
      setRound((n) => n + 1);
      setErr(null);
      return true;
    } catch (e) {
      setErr((e instanceof ApiError && t.sndWordsError[e.code ?? ""]) || t.errorGeneric);
      return false;
    }
  }

  return {
    fileName,
    sheets,
    sheet,
    sheetIdx,
    pickSheet: (i: number) => sheets && showSheet(sheets, i),
    mapping,
    setMapping,
    checking: Boolean(sheet?.rows.length) && !current,
    previewError: current?.kind === "error" ? current.message : null,
    preview,
    group,
    setGroup,
    ticked,
    tick: (rows: readonly number[], on: boolean) =>
      setTicked(on ? new Set([...ticked, ...rows]) : new Set([...ticked].filter((x) => !rows.includes(x)))),
    conflicts,
    willChange,
    willFlag,
    err,
    busy,
    open,
    done,
    undo,
    past: past.data ?? [],
    words: words.data,
    onFile,
    commit,
    undoImport,
    saveWords,
  };
}
export type AnswersImport = ReturnType<typeof useAnswersImport>;
