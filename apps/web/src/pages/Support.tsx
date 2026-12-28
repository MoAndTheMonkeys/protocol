import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SUPPORT_TOPICS, type SupportTopic } from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { dayFmt } from "../lib/format.ts";
import { sendSupport, shrinkPicture, useSupportThread, type SupportMessage } from "../lib/support.ts";
import { Notice } from "../kit.tsx";
import { holdDialogKeys, Icon } from "../ui.tsx";
import { ChatMessage } from "./ChatMessage.tsx";

const dayOf = (ms: number) => new Date(ms).toDateString();
const dayLabel = (ms: number) => (dayOf(ms) === new Date().toDateString() ? t.today : dayFmt.format(new Date(ms)));

type Pending = { key: string; body: string; screenshot: string | null; failed: boolean; topic: SupportTopic | null };

export function SupportChat({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const thread = useSupportThread(true);
  const [text, setText] = useState("");
  const [shot, setShot] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const messages = thread.data?.messages ?? [];
  const staffReadAt = thread.data?.staffReadAt ?? 0;

  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => {
    const letGo = holdDialogKeys(dialog.current!, close);
    return () => {
      letGo();
      const back =
        opener && opener !== document.body && opener.getClientRects().length > 0
          ? opener
          : document.querySelector<HTMLElement>(".topbar .helpbtn");
      back?.focus();
    };
  }, [opener]);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending.length]);

  const unread = thread.data?.unread ?? 0;
  const newestShownAt = messages.at(-1)?.createdAt;
  useEffect(() => {
    if (!unread || !newestShownAt) return;
    void api("/api/support/read", { method: "POST", body: { upTo: newestShownAt } })
      .then(() => {
        void qc.invalidateQueries({ queryKey: ["support-unread"] });
        void qc.invalidateQueries({ queryKey: ["support"] });
      })
      .catch(() => null);
  }, [unread, newestShownAt, qc]);

  async function send(body: string, topic: SupportTopic | null = null, picture: string | null = shot, retryKey?: string) {
    if (!body.trim() && !picture && !topic) return;
    const key = retryKey ?? crypto.randomUUID();
    setErr(null);
    setPending((p) => [...p.filter((x) => x.key !== key), { key, body: body.trim(), screenshot: picture, failed: false, topic }]);
    if (!retryKey) {
      setText("");
      setShot(null);
    }
    try {
      const r = await sendSupport({ body, topic, screenshot: picture });
      qc.setQueryData<{ messages: SupportMessage[] } | undefined>(["support"], (d) =>
        d ? { ...d, messages: [...d.messages.filter((m) => m.id !== r.message.id), r.message] } : d,
      );
      setPending((p) => p.filter((x) => x.key !== key));
      void qc.invalidateQueries({ queryKey: ["support"] });
    } catch (e) {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: true } : x)));
      setErr(e instanceof ApiError && e.status === 429 ? t.supportTooMany : t.supportFailed);
    }
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    try {
      setShot(await shrinkPicture(f));
      setErr(null);
    } catch {
      setErr(t.supportPictureBad);
    }
  }

  let lastDay = "";
  return (
    <div ref={dialog} className="chat" role="dialog" aria-modal="true" aria-label={t.supportTitle}>
      <div className="chat-head">
        <div className="who">
          <b>{t.supportTitle}</b>
          <small>{t.supportTeam(thread.data?.team ?? [])}</small>
        </div>
        <button type="button" className="iconbtn" aria-label={t.close} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="chat-body" aria-live="polite">
        {messages.length === 0 && pending.length === 0 && <div className="msg system">{t.supportWelcome}</div>}
        {thread.data?.earlier && <div className="msg system">{t.supportEarlierNotShown}</div>}
        {messages.map((m) => {
          const day = dayOf(m.createdAt);
          const showDay = day !== lastDay;
          lastDay = day;
          const mine = m.sender === "user";
          return (
            <div key={m.id} className="msgrow">
              {showDay && <div className="msg system">{dayLabel(m.createdAt)}</div>}
              <ChatMessage
                message={m}
                mine={mine}
                from={mine ? undefined : t.supportFromTeam(m.authorName)}
                picture={`/api/support/messages/${m.id}/screenshot`}
                readAt={staffReadAt}
              />
            </div>
          );
        })}
        {pending.map((p) => (
          <div key={p.key} className={`msg me pending${p.failed ? " failed" : ""}`}>
            {p.screenshot && <img className="shot" src={p.screenshot} alt={t.supportPicture} />}
            {p.body && <span className="text">{p.body}</span>}
            {p.failed ? (
              <button type="button" className="retry" onClick={() => void send(p.body, p.topic, p.screenshot, p.key)}>
                {t.retry}
              </button>
            ) : (
              <time>
                <span className="spinner small" aria-label={t.loading} />
              </time>
            )}
          </div>
        ))}
        <div className="msg system">{t.supportNewTopic}</div>
        <div className="topics">
          {SUPPORT_TOPICS.map((k) => (
            <button key={k} type="button" onClick={() => void send(t.supportTopics[k]!, k, null)}>
              {t.supportTopics[k]}
            </button>
          ))}
        </div>
        <div ref={end} />
      </div>
      <div className="chat-foot">
        {err && <Notice tone="err">{err}</Notice>}
        {shot && (
          <div className="notice info attached">
            <img src={shot} alt={t.supportPicture} />
            <span>{t.supportAttachNote}</span>
            <button type="button" className="link" onClick={() => setShot(null)}>
              {t.remove}
            </button>
          </div>
        )}
        <form
          className="compose"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="attach"
            aria-label={t.supportAttach}
            aria-pressed={Boolean(shot)}
            onClick={() => file.current?.click()}
          >
            <Icon name="clip" />
          </button>
          <textarea
            ref={box}
            rows={1}
            placeholder={t.supportPlaceholder}
            aria-label={t.supportYourMessage}
            value={text}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(text);
              }
            }}
          />
          <button type="submit" className="send" aria-label={t.supportSend}>
            <Icon name="send" />
          </button>
        </form>
        <p className="ctx">{t.supportContext}</p>
      </div>
    </div>
  );
}
