import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DELIVERED_STATES, funnel, inviteStage, SENT_STATES, type Guest, type MessageView, type SendView } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { fmtDateTime, fmtTime } from "../../lib/format.ts";
import type { Reply } from "../../lib/invites.ts";
import { linkClick } from "../../lib/router.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, SepLine, StatusTag } from "../../ui.tsx";
import { Funnel, type FunnelRow } from "./Funnel.tsx";
import { GuestName } from "./NewSend.tsx";
import { AutoTag, failText, lastStep, MsgPill, ReplyLine } from "./parts.tsx";
import { ExportLine } from "./SenderExport.tsx";
import type { NewSendState } from "./useNewSend.ts";

const ROWS_AT_A_TIME = 100;

type Sent = { m: MessageView; g: Guest; stage: ReturnType<typeof inviteStage> };
const BOXES = {
  sent: ({ m }: Sent) => SENT_STATES.includes(m.state),
  delivered: ({ m }: Sent) => DELIVERED_STATES.includes(m.state),
  read: ({ m }: Sent) => m.state === "read" || m.state === "answered",
  answered: ({ stage }: Sent) => stage === "answered",
  noAnswer: ({ stage }: Sent) => stage === "waiting",
  failed: ({ stage }: Sent) => stage === "failed",
};
type Box = keyof typeof BOXES;

export function sentRows(latest: ReadonlyMap<string, MessageView>, guests: readonly Guest[]): Sent[] {
  return guests
    .flatMap((g) => {
      const m = latest.get(g.id);
      return m ? [{ m, g, stage: inviteStage(m, g.status) }] : [];
    })
    .sort((a, b) => b.m.createdAt - a.m.createdAt);
}

function ResultRow({ m, g, stage }: Sent) {
  const mayNeedACall = stage === "waiting" || stage === "failed" || g.needsCall;
  return (
    <li className="guest outrow">
      <GuestName g={g} />
      <span className="outrow-message">
        <MsgPill m={m} />
        <AutoTag m={m} />
      </span>
      <span className="outrow-answer">
        <StatusTag status={g.status} />
        {g.status === "confirmed" && <small>{t.seatsN(g.seats)}</small>}
        {g.needsCall && (
          <span className="flag">
            <Icon name="flag" size={13} />
            {t.needsCall}
          </span>
        )}
      </span>
      <small className="outrow-time">{fmtTime(lastStep(m))}</small>
      {mayNeedACall && g.phone && (
        <a className="iconbtn outrow-call" href={`tel:${g.phone}`} aria-label={t.callGuest(g.name)}>
          <Icon name="phone" size={18} />
        </a>
      )}
      {m.state === "failed" && <span className="why">{failText(m)}</span>}
    </li>
  );
}

function SendLine({ x, canCancel, onCancel }: { x: SendView; canCancel: boolean; onCancel: () => void }) {
  const state = x.result ?? x.state;
  const planned = x.state === "scheduled" || x.state === "cancelled";
  const count = planned ? x.guests : x.queued;
  const tone = { failed: "failed", partial: "failed", done: "answered", scheduled: "delivered" }[state] ?? "";
  return (
    <li>
      <SepLine
        as="div"
        className="sendlog-what"
        parts={[
          t.kindName[x.kind],
          t.channelName[x.channel],
          count !== null ? t.guestsN(count) : planned && t.allEligibleGuests,
          x.skipped > 0 && t.sendSkipped(x.skipped),
          x.failed > 0 && t.sendFailed(x.failed),
          x.withdrawn > 0 && t.sendWithdrawn(x.withdrawn),
          x.state === "failed" && x.errorCode && (t.sendError[x.errorCode] ?? x.errorCode),
        ]}
      />
      <span className={`ms ${tone}`}>{t.sendState[state] ?? state}</span>
      <small>
        {fmtDateTime(planned ? (x.runAt ?? x.createdAt) : x.createdAt)}
        {x.createdBy ? ` · ${x.createdBy}` : ""}
        {x.state === "scheduled" && canCancel && (
          <>
            {" · "}
            <button type="button" className="link" onClick={onCancel}>
              {t.cancelSend}
            </button>
          </>
        )}
      </small>
    </li>
  );
}

function PastSends({
  eventId,
  sends,
  canCancel,
  canHandOver,
  refresh,
  toast,
}: {
  eventId: string;
  sends: SendView[];
  canCancel: boolean;
  canHandOver: boolean;
  refresh: () => void;
  toast: (text: string) => void;
}) {
  const qc = useQueryClient();
  const act = useAction((e) => (e instanceof ApiError && t.sendError[e.code]) || t.errorGeneric);
  const cancel = async (id: string) => {
    const cancelled = await act.run(() => api(`/api/events/${eventId}/sends/${id}/cancel`, { method: "POST", body: {} }));
    if (cancelled) toast(t.sendCancelled);
    void qc.invalidateQueries({ queryKey: ["sends", eventId] });
  };
  if (!sends.length) return null;
  return (
    <section>
      <h2 className="section-title">{t.pastSends}</h2>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <ul className="sendlog">
        {sends.map((x) =>
          x.handoff ? (
            <ExportLine key={x.id} eventId={eventId} x={x} canAct={canHandOver} onChanged={refresh} toast={toast} />
          ) : (
            <SendLine key={x.id} x={x} canCancel={canCancel} onCancel={() => void cancel(x.id)} />
          ),
        )}
      </ul>
    </section>
  );
}

export function Results({
  eventId,
  rows,
  strayReplies,
  sends,
  s,
  canSend,
  canHandOver,
  open,
  onCompose,
  refresh,
  toast,
}: {
  eventId: string;
  rows: Sent[];
  strayReplies: Reply[];
  sends: SendView[];
  s: NewSendState;
  canSend: boolean;
  canHandOver: boolean;
  open: boolean;
  onCompose: () => void;
  refresh: () => void;
  toast: (text: string) => void;
}) {
  const [box, setBox] = useState<Box | null>(null);
  const [limit, setLimit] = useState(ROWS_AT_A_TIME);
  const statuses = new Map(rows.map(({ g }) => [g.id, g.status]));
  const f = funnel(
    rows.map(({ m }) => m),
    (id) => statuses.get(id),
  );
  const invited = rows.filter(({ stage }) => stage !== "none");
  const answered = (status: string) => invited.filter(({ g }) => g.status === status).length;
  const story: FunnelRow<Box>[] = [
    { key: "sent", n: f.sent, label: t.funnelSent },
    { key: "delivered", n: f.delivered, label: t.funnelDelivered },
    { key: "read", n: f.read, label: t.funnelRead },
    { key: "answered", n: f.answered, label: t.funnelAnswered, tone: "ok" },
    { key: "noAnswer", n: f.noAnswer, label: t.funnelNoAnswer, tone: "warn" },
    { key: "failed", n: f.failed, label: t.funnelFailed, tone: "err" },
  ];
  const shown = box ? rows.filter(BOXES[box]) : rows;
  return (
    <>
      {!canSend && <p className="sub">{t.readOnlyResults}</p>}
      {rows.length === 0 ? (
        <div className="empty">
          <p>{t.resultsEmpty}</p>
          {canSend && open && (
            <button type="button" className="btn primary" onClick={onCompose}>
              {t.resultsStart}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="outcome">
            <Funnel rows={story} of={f.total} label={t.invResults} chosen={box} onChoose={(k) => setBox(box === k ? null : k)} />
            <div className="outcome-do">
              <p className="sub">{t.answeredLine(answered("confirmed"), answered("declined"))}</p>
              {f.queued > 0 && (
                <p className="sub">
                  {t.funnelQueued}: {f.queued}
                </p>
              )}
              {canSend && open && (
                <>
                  {f.noAnswer > 0 && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        s.remind();
                        onCompose();
                      }}
                    >
                      <Icon name="bell" size={16} />
                      {t.remindNoAnswer(f.noAnswer)}
                    </button>
                  )}
                  {s.emailFallbackN > 0 && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        s.resendByEmail();
                        onCompose();
                      }}
                    >
                      <Icon name="mail" size={16} />
                      {t.resendByEmail(s.emailFallbackN)}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="outhead" aria-hidden="true">
            <span>{t.resultHead.guest}</span>
            <span>{t.resultHead.message}</span>
            <span>{t.resultHead.answer}</span>
            <span>{t.resultHead.time}</span>
          </div>
          <ul className="list outlist">
            {shown.slice(0, limit).map((x) => (
              <ResultRow key={x.g.id} {...x} />
            ))}
          </ul>
          {shown.length > limit && (
            <button type="button" className="btn small" onClick={() => setLimit(shown.length)}>
              {t.showAll} ({shown.length})
            </button>
          )}
        </>
      )}
      {strayReplies.length > 0 && (
        <section>
          <h2 className="section-title">{t.repliesOfNoGuest}</h2>
          <p className="sub">{t.repliesOfNoGuestWhy}</p>
          <ul className="sendlog">
            {strayReplies.map((r) => (
              <ReplyLine key={r.id} r={r} />
            ))}
          </ul>
        </section>
      )}
      <PastSends eventId={eventId} sends={sends} canCancel={canSend} canHandOver={canHandOver && open} refresh={refresh} toast={toast} />
      {canHandOver && (
        <a className="btn small answers-link" href={`/e/${eventId}/answers`} onClick={linkClick}>
          <Icon name="inbox" size={16} />
          {t.sndImportLink}
        </a>
      )}
    </>
  );
}
