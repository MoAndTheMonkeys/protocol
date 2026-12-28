import { useState } from "react";
import type { EventDetail, Guest, Role } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { Me } from "../../lib/data.ts";
import { listSep, typeName } from "../../lib/i18n.ts";
import { Notice } from "../../kit.tsx";
import { Icon, StatusTag } from "../../ui.tsx";
import { Choice, EmailTheRest, MessageChoice, ReachNotes, SendStep, type Submitted } from "./compose.tsx";
import { MessagePreview, type Shown } from "./Preview.tsx";
import { AUDIENCES, type Audience, type NewSendState } from "./useNewSend.ts";

const starsLabel = (n: number) => `${"★".repeat(n)}${n < 5 ? ` ${t.starsAtLeast(n)}` : ""}`;

function AudienceFilters({ s, event }: { s: NewSendState; event: EventDetail }) {
  const names: Record<Audience, string> = { none: t.whoNone, waiting: t.whoWaiting, failed: t.whoFailed, all: t.whoAll };
  return (
    <div className="compose-more">
      <Choice label={t.inviteFilter} value={s.who} onChange={s.pickAudience} options={AUDIENCES.map((k) => [k, names[k]] as const)} />
      <div className="lbl">{s.cats.length ? t.categories : t.categoriesAll}</div>
      <div className="chiprow">
        {event.types.map((ty) => (
          <button key={ty.id} type="button" className="chip" aria-pressed={s.cats.includes(ty.id)} onClick={() => s.toggleCat(ty.id)}>
            {typeName(ty)}
          </button>
        ))}
        <label className="chip" aria-pressed={s.minStars > 0}>
          <select value={s.minStars} onChange={(e) => s.setMinStars(Number(e.target.value))} aria-label={t.stars}>
            <option value={0}>{t.allStars}</option>
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {starsLabel(n)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function Names({ s, stopped }: { s: NewSendState; stopped: ReadonlySet<string> }) {
  return (
    <ul className="sendlog names">
      {s.audience.map((g) => (
        <li key={g.id}>
          <label className="check">
            <input type="checkbox" checked={!s.excluded.has(g.id)} onChange={() => s.toggleGuest(g.id)} />
            <GuestName g={g} />
          </label>
          {stopped.has(g.id) ? <span className="ms failed">{t.stoppedMessages}</span> : <StatusTag status={g.status} />}
        </li>
      ))}
    </ul>
  );
}

export function GuestName({ g }: { g: Pick<Guest, "honorific" | "name"> }) {
  return (
    <span className="name">
      {g.honorific && <small>{g.honorific} </small>}
      {g.name}
    </span>
  );
}

function PreviewBeside(p: Shown) {
  const [open, setOpen] = useState(false);
  return (
    <aside className="compose-preview" data-open={open}>
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chat" size={18} />
        {open ? t.hidePreview : t.showPreview}
      </button>
      <MessagePreview {...p} />
    </aside>
  );
}

export function NewSend({
  s,
  event,
  me,
  role,
  open,
  stopped,
  onSent,
}: {
  s: NewSendState;
  event: EventDetail;
  me: Me;
  role: Role;
  open: boolean;
  stopped: ReadonlySet<string>;
  onSent: (res: Submitted) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [showNames, setShowNames] = useState(false);
  const { c, r } = s;
  const narrowed = [
    ...event.types.filter((ty) => s.cats.includes(ty.id)).map(typeName),
    ...(s.minStars ? [starsLabel(s.minStars)] : []),
  ].join(listSep);
  return (
    <div className="compose">
      <section className="sendto" aria-labelledby="sendto-h">
        {!open && <Notice tone="warn">{t.sendError.event_closed}</Notice>}
        <h2 id="sendto-h">{t.stepWho}</h2>
        <p className="sendto-line">
          <b>{t.guestsN(s.total)}</b> {t.whoLine[s.who]}
          {narrowed && <small> ({narrowed})</small>}
        </p>
        <div className="sendto-links">
          <button type="button" className="link" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            {t.choose}
          </button>
          <button type="button" className="link" aria-expanded={showNames} onClick={() => setShowNames(!showNames)}>
            {showNames ? t.hideNames : t.showNames(s.audience.length)}
          </button>
        </div>
        {choosing && <AudienceFilters s={s} event={event} />}
        {showNames && <Names s={s} stopped={stopped} />}
        {s.leftOut > 0 && <p className="sendto-out">{t.wontGet(t.guestsN(s.leftOut))}</p>}
        <ReachNotes r={r} channel={c.channel} kind={c.kind} />
        <EmailTheRest c={c} r={r} />
      </section>
      <section className="sendwhat" aria-labelledby="sendwhat-h">
        <h2 id="sendwhat-h">{t.stepMessage}</h2>
        <MessageChoice c={c} role={role} onChannel={s.pickChannel} onKind={s.pickKind} />
      </section>
      <PreviewBeside c={c} brand={me.branding} event={event} guest={r.send[0] ?? s.list[0] ?? null} />
      <section className="sendwhen" aria-labelledby="sendwhen-h">
        <h2 id="sendwhen-h">{t.stepSend}</h2>
        <Choice
          label={t.stepSend}
          value={s.later ? "later" : "now"}
          onChange={(k) => s.setLater(k === "later")}
          options={[
            ["now", t.whenNow],
            ["later", t.whenLater],
          ]}
        />
        {s.later && (
          <label className="field">
            <span>{t.whenAt}</span>
            <input className="input" type="datetime-local" dir="ltr" value={s.at} onChange={(e) => s.setAt(e.target.value)} />
          </label>
        )}
        <SendStep c={c} r={r} runAt={s.runAt} open={open} onSent={onSent} />
      </section>
    </div>
  );
}
