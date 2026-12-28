import { useLayoutEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { navigate, useSearch } from "../../lib/router.ts";
import type { ImportReport } from "./sheet.ts";

type Attempt = { jobId: string; submitted: object };

export function useImportReport(
  eventId: string,
  {
    reading,
    drafting,
    dropDraft,
    refreshGuests,
  }: { reading: boolean; drafting: boolean; dropDraft: () => void; refreshGuests: () => void },
) {
  const qc = useQueryClient();
  const reportId = new URLSearchParams(useSearch()).get("report");
  const importPath = `/e/${eventId}/import`;
  const pathOf = (jobId: string) => `${importPath}?report=${encodeURIComponent(jobId)}`;
  const keyOf = (jobId: string | null) => ["guestImportReport", eventId, jobId];
  const read = (jobId: string | null, signal?: AbortSignal) =>
    api<{ report: ImportReport | null }>(`/api/events/${eventId}/imports${jobId ? `?jobId=${encodeURIComponent(jobId)}` : ""}`, {
      signal,
    }).then((r) => r.report);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [sending, setSending] = useState(false);
  const lookupId = reportId ?? attempt?.jobId ?? null;
  const saved = useQuery({
    queryKey: keyOf(lookupId),
    queryFn: ({ signal }) => read(lookupId, signal),
    enabled: !sending && !reading && (Boolean(lookupId) || !drafting),
    retry: false,
  });
  const done = !reading && saved.data?.jobId === lookupId ? saved.data : null;
  const recoveredId = done?.jobId;

  useLayoutEffect(() => {
    if (reportId || !recoveredId || recoveredId !== attempt?.jobId || window.location.pathname !== importPath) return;
    dropDraft();
    setAttempt(null);
    navigate(`${importPath}?report=${encodeURIComponent(recoveredId)}`, { replace: true });
  }, [reportId, recoveredId, attempt, importPath, dropDraft]);

  function forget() {
    setAttempt(null);
    if (reportId) navigate(importPath, { replace: true });
  }

  function markUndone(report: ImportReport) {
    qc.setQueryData(keyOf(report.jobId), { ...report, undoneAt: Date.now() });
    void qc.invalidateQueries({ queryKey: keyOf(null) });
  }

  async function send(submitted: object): Promise<ApiError | null> {
    const jobId = attempt && JSON.stringify(attempt.submitted) === JSON.stringify(submitted) ? attempt.jobId : crypto.randomUUID();
    if (reportId) navigate(importPath, { replace: true });
    setAttempt({ jobId, submitted });
    setSending(true);
    const show = (report: ImportReport) => {
      qc.setQueryData(keyOf(jobId), report);
      refreshGuests();
      for (const queryKey of [["events"], ["event", eventId], ["library"], ["eventConfig", eventId], keyOf(null)])
        void qc.invalidateQueries({ queryKey });
    };
    try {
      const report = await api<ImportReport>(`/api/events/${eventId}/import`, {
        method: "POST",
        body: { jobId, ...submitted },
        compress: true,
      });
      if (report?.jobId !== jobId) throw new Error(t.importUnverified);
      show(report);
      return null;
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && e.status !== 408) {
        setAttempt(null);
        return e;
      }
      const report = await read(jobId).catch(() => undefined);
      if (report) show(report);
      else if (report === null) qc.setQueryData(keyOf(jobId), null);
      return null;
    } finally {
      setSending(false);
    }
  }

  return {
    done,
    sending,
    importPath,
    lastPath: !lookupId && !drafting && saved.data ? pathOf(saved.data.jobId) : null,
    unverified: Boolean(lookupId) && !sending && !reading,
    checking: saved.isFetching,
    waiting: Boolean(lookupId && (saved.data !== null || saved.isFetching)),
    check: () => void saved.refetch(),
    forget,
    markUndone,
    send,
  };
}
