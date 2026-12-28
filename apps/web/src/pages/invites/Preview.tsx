import {
  addressName,
  fillPlatformTemplate,
  fillTemplate,
  guestStartTime,
  invitationLetter,
  platformBodyValues,
  platformTemplate,
  type Branding,
  type EventDetail,
  type Guest,
} from "@protocol/domain";
import { t } from "../../strings.ts";
import { DEFAULT_LOGO } from "../../lib/brand.ts";
import { fmtTime } from "../../lib/format.ts";
import { Icon } from "../../ui.tsx";
import type { Compose } from "./compose.tsx";

export type Shown = { c: Compose; brand: Branding; event: EventDetail; guest: Pick<Guest, "honorific" | "name" | "sessionId"> | null };

function WhatsApp({ c, brand, event, guestName }: Omit<Shown, "guest"> & { guestName: string }) {
  const { template } = c;
  const shared = template && platformTemplate(template.name, template.language);
  const text =
    template &&
    (shared
      ? fillPlatformTemplate(
          shared,
          platformBodyValues(shared, {
            orgNameAr: brand.nameAr,
            orgNameEn: brand.nameEn ?? null,
            eventName: event.nameAr,
            eventNameEn: event.nameEn ?? null,
            startsOn: event.startsOn,
            venue: event.venue,
            token: "…",
          }),
        )
      : fillTemplate(
          { body: template.body, namedParams: Boolean(template.namedParams) },
          { guestName, eventName: event.nameAr, answerUrl: `${window.location.origin}/a/…`, token: "…" },
        ));
  return (
    <div className="wa">
      <div className="wa-top">
        <Icon name="back" size={18} />
        <img src={brand.logo ?? DEFAULT_LOGO} alt="" />
        <b>{brand.nameAr}</b>
      </div>
      {template ? (
        <div className="wa-bubble">
          <div className="wa-text" dir="auto">
            {text}
          </div>
          <div className="wa-time">{fmtTime(Date.now())}</div>
          {template.buttons.length > 0 && (
            <div className="wa-btns">
              {template.buttons.map((b, i) => (
                <span key={i}>{b.text ?? b.type}</span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="wa-none">{t.waTemplateNone}</p>
      )}
    </div>
  );
}

function Mail({ c, brand, event, guest, guestName }: Shown & { guestName: string }) {
  const letter = invitationLetter(
    brand.nameAr,
    guestName,
    {
      nameAr: event.nameAr,
      startsOn: event.startsOn,
      venue: event.venue,
      time: guestStartTime(event.sessions, guest?.sessionId ?? null),
    },
    c.kind,
  );
  return (
    <div className="mail" dir="rtl">
      <div className="from">
        <img src={brand.logo ?? DEFAULT_LOGO} alt="" />
        <span>
          <b>{c.channels.data?.email?.senderName || brand.nameAr}</b>
          {letter.subject}
        </span>
      </div>
      <div className="mb">
        <h3>{brand.nameAr}</h3>
        {letter.lines.map((x, i) => (
          <p key={i}>{x}</p>
        ))}
        <p>
          <span className="btn primary small">{letter.buttonLabel}</span>
        </p>
        {letter.after.map((x, i) => (
          <p key={i} className="small">
            {x}
          </p>
        ))}
      </div>
      <div className="mf">
        <u>{letter.footerLabel}</u>
      </div>
    </div>
  );
}

export function MessagePreview(p: Shown) {
  const guestName = p.guest ? addressName(p.guest.honorific, p.guest.name) : t.previewGuest;
  return (
    <div className="phone" role="group" aria-label={t.previewInLook}>
      {p.c.channel === "whatsapp" ? <WhatsApp {...p} guestName={guestName} /> : <Mail {...p} guestName={guestName} />}
    </div>
  );
}
