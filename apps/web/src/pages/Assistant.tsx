import { useMemo, useState, type FormEvent } from "react";
import {
  detailErrorKey,
  findDuplicates,
  HONORIFIC_CHOICES,
  missingRequired,
  nameKey,
  splitHonorific,
  type DetailPatch,
  type DetailValue,
} from "@protocol/domain";
import { DetailField, detailLabel } from "../details.tsx";
import { listSep } from "../lib/i18n.ts";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { useConfig, useEvent, useGuests, type Me } from "../lib/data.ts";
import { linkClick, useTitle } from "../lib/router.ts";
import { Notice, PageHead, useAction } from "../kit.tsx";
import { ClosedNotice, Icon, useToast } from "../ui.tsx";
import { postOf } from "./people/person.ts";

type Proposal = {
  honorific: string;
  name: string;
  position: string;
  entity: string;
  sourceUrl: string;
  sourceTitle: string;
  sourceDate: string;
};
type Answer = { requestId: string; summary: string; proposals: Proposal[]; costUsd: number };

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : "");
const refusal = (e: unknown) =>
  ({
    event_closed: t.closedAttempt,
    assistant_off: t.assistantOff,
    monthly_cap: t.assistantMonthlyCap,
    daily_cap: t.assistantDailyCap,
  })[codeOf(e)] ?? (e instanceof AddFailed ? e.message : t.assistantUnavailable);
class AddFailed extends Error {}

const knownHonorific = (h: string) => {
  const parsed = splitHonorific(`${h} x`).honorific;
  return HONORIFIC_CHOICES.some((c) => c.label === parsed) ? parsed : parsed || h;
};

export function Assistant({ eventId, me, closed }: { eventId: string; me: Me; closed: boolean }) {
  useTitle(t.assistantTitle);
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  const config = useConfig();
  const toast = useToast();
  const [request, setRequest] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [values, setValues] = useState<DetailPatch>({});
  const act = useAction(refusal);
  const required = useMemo(() => (ev.data?.details ?? []).filter((d) => d.required), [ev.data]);
  const missing = missingRequired(required, values);
  const on = Boolean(me.branding.assistantEnabled) && config.data?.assistantConfigured;
  const locked = closed || act.busy;
  const onList = (p: Proposal) => findDuplicates({ name: p.name }, sync.guests).length > 0;

  function ask(e: FormEvent) {
    e.preventDefault();
    if (locked || !on) return;
    void act.run(async () => {
      const r = await api<Answer>("/api/assistant/find", { method: "POST", body: { eventId, request }, eventId });
      setAnswer(r);
      setPicked(new Set(r.proposals.flatMap((p, i) => (onList(p) ? [] : [i]))));
    });
  }

  async function addPicked({ requestId, proposals }: Answer) {
    const added: string[] = [];
    const addedKeys = new Set<string>();
    const failed = new Set<number>();
    let detailProblem = "";
    let closedNow = false;
    const details = Object.fromEntries(required.map((d) => [d.id, values[d.id] ?? null]).filter(([, v]) => v !== null));
    for (const [i, p] of proposals.entries()) {
      if (!picked.has(i) || addedKeys.has(nameKey(p.name))) continue;
      if (closedNow) {
        failed.add(i);
        continue;
      }
      try {
        await sync.add({
          honorific: p.honorific ? knownHonorific(p.honorific) : null,
          name: p.name,
          position: p.position || null,
          entity: p.entity || null,
          notes: `${t.assistantSource}: ${p.sourceUrl}${p.sourceDate ? ` (${p.sourceDate})` : ""}`,
          ...(required.length ? { details } : {}),
        });
        added.push(p.name);
        addedKeys.add(nameKey(p.name));
      } catch (e) {
        failed.add(i);
        closedNow = codeOf(e) === "event_closed";
        const bad = detailErrorKey(codeOf(e) || null);
        const def = bad && (ev.data?.details ?? []).find((d) => d.key === bad.key);
        if (bad) detailProblem = (bad.kind === "required" ? t.detailRequired : t.detailInvalid)(def ? detailLabel(def) : bad.key);
      }
    }
    if (added.length) {
      await api(`/api/assistant/${requestId}/accepted`, { method: "POST", body: { names: added }, eventId }).catch(() => null);
      toast.show({ text: t.importDone(added.length) });
    }
    if (!failed.size) return setAnswer(null);
    setPicked(failed);
    if (detailProblem) void ev.refetch();
    throw new AddFailed(closedNow ? t.closedAttempt : [t.assistantAddFailed(failed.size), detailProblem].filter(Boolean).join(" "));
  }

  async function add() {
    if (!answer || locked) return;
    setAdding(true);
    await act.run(() => addPicked(answer));
    setAdding(false);
  }

  const toggle = (i: number) =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  const searching = act.busy && !adding;
  return (
    <main className="page">
      <PageHead title={t.assistantTitle} parts={[t.assistantSub]} />
      {closed && <ClosedNotice eventId={eventId} text={t.addClosed} unsaved={Boolean(request.trim() || answer)} />}
      {!on && <Notice tone="info">{t.assistantOff}</Notice>}
      <form className="ask" onSubmit={ask}>
        <textarea
          className="input"
          rows={2}
          value={request}
          onChange={(e) => setRequest(e.target.value)}
          aria-label={t.assistantRequest}
          placeholder={t.assistantRequest}
          disabled={!on || locked}
          required
        />
        {on && !answer && !request && (
          <div className="chiprow">
            {t.assistantExamples.map((example) => (
              <button key={example} type="button" className="chip" disabled={locked} onClick={() => setRequest(example)}>
                {example}
              </button>
            ))}
          </div>
        )}
        <div className="row-actions">
          <button className={answer ? "btn" : "btn primary"} disabled={!on || locked || request.trim().length < 4}>
            {searching ? <span className="spinner" /> : <Icon name="spark" />}
            {searching ? t.assistantWorking : t.assistantAsk}
          </button>
        </div>
      </form>
      {act.error && !closed && (
        <Notice tone="err">
          {act.error}{" "}
          <a href={`/e/${eventId}/add`} onClick={linkClick}>
            {t.navAdd}
          </a>
        </Notice>
      )}
      {answer && (
        <section>
          <h2 className="section-title">{t.assistantFound(answer.proposals.length)}</h2>
          {answer.summary && <p className="sub">{answer.summary}</p>}
          {answer.proposals.length > 0 && (
            <>
              <div className="proposals">
                {answer.proposals.map((p, i) => (
                  <ProposalRow key={i} p={p} on={picked.has(i)} onList={onList(p)} locked={locked} onToggle={() => toggle(i)} />
                ))}
              </div>
              <p className="sub">{t.assistantNoContact}</p>
              {required.length > 0 && (
                <div className="assistant-details">
                  <h3 className="section-title">{t.assistantDetailsTitle}</h3>
                  <p className="sub">{t.assistantDetailsSub}</p>
                  {required.map((d) => (
                    <DetailField
                      key={d.id}
                      def={d}
                      value={(values[d.id] ?? null) as DetailValue | null}
                      onChange={(v) => setValues((x) => ({ ...x, [d.id]: v }))}
                      disabled={locked}
                    />
                  ))}
                  {missing.length > 0 && picked.size > 0 && (
                    <Notice tone="warn">{t.assistantDetailsMissing(missing.map(detailLabel).join(listSep))}</Notice>
                  )}
                </div>
              )}
              <div className="stick-foot">
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={locked || picked.size === 0 || missing.length > 0}
                    onClick={() => void add()}
                  >
                    {adding ? <span className="spinner" /> : t.assistantAdd(picked.size)}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}
      {toast.node}
    </main>
  );
}

function ProposalRow({
  p,
  on,
  onList,
  locked,
  onToggle,
}: {
  p: Proposal;
  on: boolean;
  onList: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="proposal">
      <input type="checkbox" checked={on} disabled={locked} onChange={onToggle} />
      <span>
        <span className="name">
          {p.honorific && <small>{p.honorific} </small>}
          {p.name} {onList && <span className="pill duplicate">{t.assistantOnList}</span>}
        </span>
        <span className="pos">{postOf(p)}</span>
      </span>
      <span className="src">
        {t.assistantSource}:{" "}
        <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">
          {p.sourceTitle || new URL(p.sourceUrl).host}
        </a>
        {p.sourceDate && ` (${p.sourceDate})`}
      </span>
    </label>
  );
}
