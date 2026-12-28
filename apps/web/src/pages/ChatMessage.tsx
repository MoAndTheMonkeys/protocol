import { t } from "../strings.ts";
import { fmtDateTime, fmtTime } from "../lib/format.ts";
import type { SupportMessage } from "../lib/support.ts";

export function ChatMessage({
  message: m,
  mine,
  from,
  picture,
  opensPicture = false,
  readAt,
  context,
}: {
  message: SupportMessage;
  mine: boolean;
  from?: string;
  picture: string;
  opensPicture?: boolean;
  readAt: number | null;
  context?: string;
}) {
  const shot = m.hasScreenshot && <img className="shot" src={picture} alt={t.supportPicture} loading="lazy" />;
  return (
    <div className={`msg${mine ? " me" : ""}`}>
      {from && <span className="from">{from}</span>}
      {shot && opensPicture ? (
        <a href={picture} target="_blank" rel="noopener">
          {shot}
        </a>
      ) : (
        shot
      )}
      {m.body && <span className="text">{m.body}</span>}
      <time dateTime={new Date(m.createdAt).toISOString()} title={fmtDateTime(m.createdAt)}>
        {fmtTime(m.createdAt)}
        {mine && readAt && readAt >= m.createdAt ? ` · ${t.supportRead}` : ""}
      </time>
      {context && (
        <small className="ctxline" dir="ltr">
          {context}
        </small>
      )}
    </div>
  );
}
