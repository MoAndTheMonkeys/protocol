import { useState, type ReactNode } from "react";
import {
  can,
  emailKey,
  PENDING_STATUSES,
  reach,
  SKIPPED_HELD_BY_A_SHEET,
  type Channel,
  type Guest,
  type MessageKind,
  type Role,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { consentSentenceEn } from "../../strings-consent-en.ts";
import { ApiError } from "../../lib/api.ts";
import { fmtDateTime } from "../../lib/format.ts";
import { isEn } from "../../lib/i18n.ts";
import { linkClick } from "../../lib/router.ts";
import {
  languageName,
  sendMessages,
  templateKey,
  templateSnippet,
  useChannels,
  useConsent,
  useTemplates,
  type useMessages,
} from "../../lib/invites.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";

export function Choice<K extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly (readonly [K, string])[];
  value: K | null;
  disabled?: boolean;
  onChange: (k: K) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([k, name]) => (
        <button key={k} type="button" disabled={disabled} aria-pressed={value === k} onClick={() => onChange(k)}>
          {name}
        </button>
      ))}
    </div>
  );
}

export type Submitted = { queued: number; skipped: number; heldByASheet: number; scheduled: number | null };

export const sentText = (res: Submitted): string =>
  [
    t.sentResult(t.guestsN(res.queued)),
    res.skipped ? t.skippedNote(t.guestsN(res.skipped)) : "",
    res.heldByASheet ? t.reachHeldByASheet(t.guestsN(res.heldByASheet)) : "",
  ]
    .filter(Boolean)
    .join(" ");

export function useCompose(eventId: string, firstKind: MessageKind = "invitation", enabled = true) {
  const channels = useChannels(enabled);
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [kind, setKind] = useState<MessageKind>(firstKind);
  const shared = channels.data?.whatsappSender === "platform";
  const waConnected = Boolean(channels.data?.whatsapp) || shared;
  const templates = useTemplates(enabled && channel === "whatsapp" && waConnected);
  const usable = (templates.data ?? []).filter((x) => x.usable);
  const [chosen, setTemplate] = useState<string | null>(null);
  const template = usable.find((x) => templateKey(x) === chosen) ?? usable[0] ?? null;
  const consent = useConsent(eventId, enabled);
  const [ticked, setTicked] = useState(false);
  const [emailTheRest, setEmailTheRest] = useState(true);
  const act = useAction((e) => (e instanceof ApiError && t.sendError[e.code]) || t.errorGeneric);

  async function submit(r: Reach, runAt: number | null): Promise<Submitted | null> {
    const res: Submitted = { queued: 0, skipped: 0, heldByASheet: 0, scheduled: null };
    const send = async (via: Channel, guests: Guest[]) => {
      if (!guests.length) return;
      const said = await sendMessages({
        eventId,
        channel: via,
        kind,
        guestIds: guests.map((g) => g.id),
        template: via === "whatsapp" && template ? { name: template.name, language: template.language } : null,
        runAt,
      });
      if ("scheduled" in said) {
        res.scheduled = said.scheduled.runAt;
        return;
      }
      const held = said.skipped.filter((x) => x.reason === SKIPPED_HELD_BY_A_SHEET).length;
      res.queued += said.queued;
      res.heldByASheet += held;
      res.skipped += said.skipped.length - held;
    };
    const sent = await act.run(async () => {
      await send(channel, r.send);
      await send("email", r.fallback);
      setTicked(false);
    });
    return sent ? res : null;
  }

  return {
    channels,
    channel,
    pickChannel: (x: Channel) => {
      setChannel(x);
      act.clear();
    },
    kind,
    setKind,
    shared,
    waConnected,
    templates,
    template,
    setTemplate,
    consent,
    ticked,
    setTicked,
    emailTheRest,
    setEmailTheRest,
    act,
    queueReady: channels.data?.queueReady !== false,
    channelReady: channel === "email" || (waConnected && Boolean(template)),
    submit,
  };
}
export type Compose = ReturnType<typeof useCompose>;

export function useReach(guests: Guest[], c: Compose, msgs: ReturnType<typeof useMessages>) {
  const { stopped } = msgs;
  if (c.kind === "reminder") {
    const invited = new Set<string>();
    for (const [gid, list] of msgs.byGuest)
      if (list.some((m) => m.kind === "invitation" && ["sent", "delivered", "read"].includes(m.state))) invited.add(gid);
    const isWaiting = (g: Guest) => invited.has(g.id) && PENDING_STATUSES.includes(g.status);
    return {
      ...reach(guests.filter(isWaiting), c.channel, { stopped }),
      notWaiting: guests.filter((g) => !isWaiting(g)),
      fallback: [] as Guest[],
    };
  }
  const r = reach(guests, c.channel, { stopped, alreadySent: msgs.invited[c.channel], heldByASheet: msgs.heldByASheet });
  const fallback =
    c.channel === "whatsapp" && c.emailTheRest
      ? r.noAddress.filter((g) => emailKey(g.email) && !stopped.has(g.id) && !msgs.invited.email.has(g.id))
      : [];
  return { ...r, notWaiting: [] as Guest[], fallback };
}
export type Reach = ReturnType<typeof useReach>;

export function ReachNotes({ r, channel, kind }: { r: Reach; channel: Channel; kind: MessageKind }) {
  const inviting = kind === "invitation";
  const noAddress = r.noAddress.length - r.fallback.length;
  const notes = (
    [
      [inviting ? r.heldByASheet.length : 0, t.reachHeldByASheet],
      [r.stopped.length, t.reachStopped],
      [noAddress, channel === "whatsapp" ? t.reachNoPhone : t.reachNoEmail],
      [inviting ? r.already.length : 0, t.reachAlready],
      [inviting ? 0 : r.notWaiting.length, t.reachNotWaiting],
    ] as const
  ).filter(([n]) => n > 0);
  if (!notes.length) return null;
  return (
    <ul className="leftout">
      {notes.map(([n, says]) => (
        <li key={says("")}>{says(t.guestsN(n))}</li>
      ))}
    </ul>
  );
}

export function EmailTheRest({ c, r }: { c: Compose; r: Reach }) {
  const n = c.channel === "whatsapp" && c.kind === "invitation" ? r.noAddress.filter((g) => emailKey(g.email)).length : 0;
  if (!n) return null;
  return (
    <label className="check">
      <input type="checkbox" checked={c.emailTheRest} onChange={(e) => c.setEmailTheRest(e.target.checked)} />
      <span>{t.emailFallback(t.guestsN(n))}</span>
    </label>
  );
}

function TemplatePicker({ c }: { c: Compose }) {
  if (!c.templates.data?.length || !c.template) return <Notice tone="warn">{t.waTemplateNone}</Notice>;
  const chosen = templateKey(c.template);
  return (
    <details className="tpl">
      <summary>
        <span className="tpl-text">
          <small>{t.waTemplate}</small>
          <bdi>{templateSnippet(c.template)}</bdi>
        </span>
        <span className="link">{t.choose}</span>
      </summary>
      <div role="radiogroup" aria-label={t.waTemplate}>
        {c.templates.data.map((x) => (
          <label key={templateKey(x)} className={`check tplrow${x.usable ? "" : " off"}`}>
            <input
              type="radio"
              name="template"
              disabled={!x.usable}
              checked={chosen === templateKey(x)}
              onChange={() => c.setTemplate(templateKey(x))}
            />
            <span>
              <bdi>{templateSnippet(x)}</bdi>
              <small>
                {languageName(x.language)} · <bdi>{x.name}</bdi>
                {!x.usable && x.problem && ` · ${t.templateProblem[x.problem] ?? x.problem}`}
              </small>
            </span>
          </label>
        ))}
      </div>
      <p className="hint">{t.waTemplateHint}</p>
    </details>
  );
}

function WhatsAppState({ c, role }: { c: Compose; role: Role }) {
  if (!c.channels.data) return null;
  if (!c.waConnected)
    return (
      <Notice tone="warn">
        {t.waNotConnected}{" "}
        {can(role, "channel.manage") ? (
          <a href="/settings/channels" onClick={linkClick}>
            {t.waNotConnectedAdmin}
          </a>
        ) : (
          t.waNotConnectedAsk
        )}
      </Notice>
    );
  return (
    <>
      {c.shared && (c.channels.data.platform?.held ? <Notice tone="warn">{t.pwHeld}</Notice> : <p className="hint">{t.pwSendVia}</p>)}
      {c.templates.isError ? <Notice tone="err">{t.sendError.provider_unavailable}</Notice> : c.templates.data && <TemplatePicker c={c} />}
    </>
  );
}

export function MessageChoice({
  c,
  role,
  onChannel = c.pickChannel,
  onKind = c.setKind,
}: {
  c: Compose;
  role: Role;
  onChannel?: (x: Channel) => void;
  onKind?: (k: MessageKind) => void;
}) {
  return (
    <>
      <div className="channels" role="group" aria-label={t.channel}>
        {(["whatsapp", "email"] as const).map((x) => (
          <button key={x} type="button" aria-pressed={c.channel === x} onClick={() => onChannel(x)}>
            <Icon name={x === "email" ? "mail" : x} size={18} />
            {t.channelName[x]}
          </button>
        ))}
        <button type="button" disabled>
          {t.channelName.sms} <small>{t.soon}</small>
        </button>
      </div>
      <Choice
        label={t.messageKind}
        value={c.kind}
        onChange={onKind}
        options={[
          ["invitation", t.kindName.invitation!],
          ["reminder", t.kindName.reminder!],
        ]}
      />
      {!c.queueReady && <Notice tone="warn">{t.queueNotReady}</Notice>}
      {c.channel === "whatsapp" && <WhatsAppState c={c} role={role} />}
    </>
  );
}

export function ConsentBox({
  consent,
  checked,
  onChange,
}: {
  consent: ReturnType<typeof useConsent>["data"];
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const wording = consent && (isEn ? consentSentenceEn(consent.organisationName) : consent.wording);
  return (
    <label className="check consent">
      <input type="checkbox" checked={checked} disabled={!wording} onChange={(e) => onChange(e.target.checked)} />
      <span>{wording ?? t.loading}</span>
    </label>
  );
}

export function SendStep({
  c,
  r,
  runAt = null,
  open = true,
  onSent,
  cancel,
}: {
  c: Compose;
  r: Reach;
  runAt?: number | null;
  open?: boolean;
  onSent: (res: Submitted) => void;
  cancel?: ReactNode;
}) {
  const total = r.send.length + r.fallback.length;
  const timeSet = runAt === null || Number.isFinite(runAt);
  const via = r.fallback.length === 0 ? c.channel : r.send.length ? "both" : "email";
  const ready = open && c.ticked && total > 0 && !c.act.busy && c.queueReady && timeSet && (r.send.length === 0 || c.channelReady);
  return (
    <>
      <ConsentBox consent={c.consent.data} checked={c.ticked} onChange={c.setTicked} />
      {c.channel === "whatsapp" && <p className="hint">{c.shared ? t.pwCostNote : t.costNote}</p>}
      {c.act.error && <Notice tone="err">{c.act.error}</Notice>}
      <div className={cancel ? "sheet-foot" : "sendfoot"}>
        {cancel}
        <button
          type="button"
          className="btn primary"
          disabled={!ready}
          onClick={async () => {
            const res = await c.submit(r, runAt);
            if (res) onSent(res);
          }}
        >
          <Icon name="send" size={18} />
          {c.act.busy ? t.sendingNow : t.sendTo(total, c.kind, via, runAt !== null && timeSet ? fmtDateTime(runAt) : null)}
        </button>
      </div>
    </>
  );
}
