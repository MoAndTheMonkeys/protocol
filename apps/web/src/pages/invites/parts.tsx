import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  can,
  emailKey,
  inviteStage,
  PENDING_STATUSES,
  RETRY_RULE,
  waNumber,
  type Branding,
  type EventDetail,
  type Guest,
  type MessageView,
  type Role,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { failReasonOf } from "../../lib/failText.ts";
import { api, ApiError } from "../../lib/api.ts";
import { fmtDateTime } from "../../lib/format.ts";
import { answerLine, answerSource } from "../../lib/guestList.ts";
import { useMessages, type Reply } from "../../lib/invites.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, Sheet } from "../../ui.tsx";
import { EmailTheRest, MessageChoice, ReachNotes, SendStep, sentText, useCompose, useReach } from "./compose.tsx";
import { MessagePreview } from "./Preview.tsx";

export function MsgPill({ m }: { m: MessageView | undefined }) {
  if (!m) return null;
  return (
    <span className={`ms ${m.state}`} title={t.kindName[m.kind]}>
      <Icon name={m.channel === "whatsapp" ? "whatsapp" : m.channel === "outside" ? "sms" : "mail"} size={13} />
      {m.channel === "outside" && m.state === "sent" ? t.sndSentOutside : t.msgState[m.state]}
    </span>
  );
}

export function failText(m: Pick<MessageView, "errorCode" | "auto" | "heldRetry">): string {
  return failReasonOf(t, m);
}

export function AutoTag({ m }: { m: Pick<MessageView, "auto"> }) {
  if (!m.auto) return null;
  return <span className="autotag">{m.auto === RETRY_RULE ? t.retryTag : t.auAuto}</span>;
}

export function SendSheet({
  eventId,
  guests,
  event,
  brand,
  role,
  onClose,
  onSent,
}: {
  eventId: string;
  guests: Guest[];
  event: EventDetail;
  brand: Branding;
  role: Role;
  onClose: () => void;
  onSent: (text: string) => void;
}) {
  const msgs = useMessages(eventId);
  const allInvited =
    guests.length > 0 &&
    guests.every((g) => {
      const latest = msgs.latest.get(g.id);
      return !latest?.linkStopped && inviteStage(latest, g.status) !== "none";
    });
  const c = useCompose(eventId, allInvited ? "reminder" : "invitation");
  const [previewed, setPreviewed] = useState(0);
  const r = useReach(guests, c, msgs);
  const previewList = r.send.length ? r.send : guests;
  const at = previewed % Math.max(1, previewList.length);

  return (
    <Sheet title={t.sendTitle(t.guestsN(guests.length))} onClose={onClose}>
      <MessageChoice c={c} role={role} />
      <div className="previewhead">
        <span className="lbl">{t.previewInLook}</span>
        {previewList.length > 1 && (
          <button type="button" className="link" onClick={() => setPreviewed(at + 1)}>
            {t.previewNext(at + 1, previewList.length)}
          </button>
        )}
      </div>
      <MessagePreview c={c} brand={brand} event={event} guest={previewList[at] ?? null} />
      <ReachNotes r={r} channel={c.channel} kind={c.kind} />
      <EmailTheRest c={c} r={r} />
      <SendStep
        c={c}
        r={r}
        onSent={(res) => onSent(sentText(res))}
        cancel={
          <button type="button" className="btn" onClick={onClose}>
            {t.cancel}
          </button>
        }
      />
    </Sheet>
  );
}

export const lastStep = (m: MessageView) => m.answeredAt ?? m.readAt ?? m.deliveredAt ?? m.sentAt ?? m.failedAt ?? m.createdAt;

export function ReplyLine({ r, from }: { r: Reply; from?: string }) {
  const meaning = t.replyMeaning[r.meaning ?? "unclear"];
  return (
    <li className="reply">
      <span>
        {from && <b>{from}:</b>} {r.lastDigits && <b dir="ltr">•••• {r.lastDigits}</b>} «{r.body ?? meaning}»{" "}
        <small className="why">({meaning})</small>
      </span>
      <small>{fmtDateTime(r.at)}</small>
    </li>
  );
}

export function GuestMessages({
  g,
  list,
  replies,
  stopped,
  oldLink,
  needsCallAt,
  role,
  readOnly = false,
  onSend,
  onClear,
  onRevoked,
  onOldLinkStopped,
}: {
  g: Guest;
  list: MessageView[];
  replies: Reply[];
  stopped: boolean;
  oldLink: boolean;
  needsCallAt: number | undefined;
  role: Role;
  readOnly?: boolean;
  onSend: () => void;
  onClear: (cleared: boolean) => void;
  onRevoked: (n: number) => void;
  onOldLinkStopped: (sendNext: boolean) => Promise<void>;
}) {
  const act = useAction((e) => {
    const code = e instanceof ApiError ? e.code : null;
    return code === "stale" ? t.linksNotStopped : code === "call_changed" ? t.needsCallChanged : t.errorGeneric;
  });
  const answered = Boolean(g.answerVia) && !PENDING_STATUSES.includes(g.status);
  const byTeam = answered && answerSource(g.answerVia) === "team";
  const setter = useQuery({
    queryKey: ["statusBy", g.id, g.version],
    enabled: byTeam,
    staleTime: Infinity,
    queryFn: () =>
      api<{ activity: { userName: string | null; via: string | null }[] }>(
        `/api/events/${g.eventId}/activity?guest=${encodeURIComponent(g.id)}&field=status&limit=1`,
      ).then((r) => (r.activity[0] && !r.activity[0].via ? r.activity[0].userName : null)),
  });
  const items = [
    ...list.map((m) => ({
      at: lastStep(m),
      node: (
        <li key={m.id}>
          <span>
            {t.kindName[m.kind]} · {t.channelName[m.channel]} <MsgPill m={m} />
            <AutoTag m={m} />
            {m.state === "failed" && <small className="why"> {failText(m)}</small>}
            {m.linkStopped && <small className="why"> {t.oldLinkStopped}</small>}
          </span>
          <small>{fmtDateTime(lastStep(m))}</small>
        </li>
      ),
    })),
    ...replies.map((r) => ({ at: r.at, node: <ReplyLine key={r.id} r={r} from={t.replyFrom} /> })),
  ].sort((a, b) => b.at - a.at);

  const clear = async () =>
    onClear(
      await act.run(() => api(`/api/guests/${g.id}/needs-call/clear`, { method: "POST", body: { needsCallAt }, eventId: g.eventId })),
    );
  const revoke = () =>
    act.run(async () =>
      onRevoked((await api<{ revoked: number }>(`/api/guests/${g.id}/answer-links/revoke`, { method: "POST", body: {} })).revoked),
    );

  const canSend = !readOnly && !stopped && Boolean(waNumber(g.phone) || emailKey(g.email));
  const stopOldLink = () =>
    act.run(async () => {
      await api(`/api/guests/${g.id}/answer-links/revoke`, { method: "POST", body: { oldContactOnly: true } });
      await onOldLinkStopped(canSend);
    });

  return (
    <div className="msgpanel">
      <div className="lbl">{t.history}</div>
      {needsCallAt && (
        <div className="notice warn">
          <b>{t.needsCall}.</b> {t.needsCallHint}
          {!readOnly && can(role, "guest.update") && (
            <div>
              <button type="button" className="btn small" style={{ marginTop: 8 }} disabled={act.busy} onClick={clear}>
                <Icon name="check" size={16} />
                {t.needsCallClear}
              </button>
            </div>
          )}
        </div>
      )}
      {oldLink && can(role, "invite.send") && (
        <div className="notice warn">
          {t.oldLinkWhy}
          <div>
            <button type="button" className="btn small" style={{ marginTop: 8 }} disabled={act.busy} onClick={stopOldLink}>
              <Icon name={canSend ? "send" : "x"} size={16} />
              {canSend ? t.stopOldLinkAndSend : t.stopOldLink}
            </button>
          </div>
        </div>
      )}
      {items.length === 0 ? (
        <p className="sub" style={{ margin: 0 }}>
          {t.historyEmpty}
        </p>
      ) : (
        <ul className="sendlog">{items.map((x) => x.node)}</ul>
      )}
      {answered && g.answerVia && <p className="savestate">{answerLine(t, g.answerVia, byTeam ? (setter.data ?? null) : null)}</p>}
      {stopped && (
        <p className="savestate">
          <span className="ms failed">{t.stoppedMessages}</span>
        </p>
      )}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      {can(role, "invite.send") && (canSend || list.length > 0) && (
        <div className="contact">
          {canSend && (
            <button type="button" className="btn small primary" onClick={onSend}>
              <Icon name="send" size={16} />
              {list.length ? t.resendOne : t.sendOne}
            </button>
          )}
          {list.length > 0 && (
            <button type="button" className="btn small" disabled={act.busy} onClick={revoke}>
              {t.revokeLinks}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
