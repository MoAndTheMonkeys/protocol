import { useCallback, useEffect, useState, type ReactNode } from "react";
import { addressName, ANSWER_NOTE_MAX, icsEvent } from "@protocol/domain";
import { answerStrings, type AnswerStrings } from "../strings-answer.ts";
import { api, ApiError } from "../lib/api.ts";
import { applyBranding } from "../lib/brand.ts";
import { Icon, type IconName } from "../ui.tsx";
import "../styles-answer.css";

type AnswerData = {
  organisation: { nameAr: string; nameEn: string | null; logo: string | null; primary: string; secondary: string };
  event: { name: string; nameEn: string | null; date: string | null; venue: string | null };
  guest: {
    honorific: string | null;
    name: string;
    seats: number;
    seatsMax: number;
    answer: "attend" | "decline" | null;
    session?: Session | null;
  };
  sessions?: Session[];
  stopped: boolean;
  closed?: boolean;
};
type Session = { id: string; name: string; startsAt: string | null };

type View = "open" | "attended" | "declined" | "stopAsk" | "stopped";
type Lang = "ar" | "en";
const LANG_KEY = "answer:lang";

const viewOf = (answer: AnswerData["guest"]["answer"]): View =>
  answer === "attend" ? "attended" : answer === "decline" ? "declined" : "open";

function dayParts(iso: string | null, lang: Lang) {
  if (!iso) return null;
  const day = new Date(iso + "T12:00:00");
  if (Number.isNaN(day.getTime())) return null;
  const write = (calendar: string, parts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(`${lang === "ar" ? "ar-SA-u-nu-latn" : "en-GB-u"}-ca-${calendar}`, parts).format(day);
  return {
    weekday: write("gregory", { weekday: "long" }),
    day: write("gregory", { day: "numeric" }),
    month: write("gregory", { month: "long" }),
    year: write("gregory", { year: "numeric" }),
    hijri: write("islamic-umalqura", { day: "numeric", month: "long", year: "numeric" }),
  };
}

const mapLink = (venue: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue)}`;

function saveCalendar(token: string, data: AnswerData, eventName: string, lang: Lang) {
  const g = data.guest;
  const text = icsEvent({
    uid: `${token.slice(0, 12)}@answer`,
    title: eventName,
    date: data.event.date,
    time: g.session?.startsAt ?? null,
    venue: data.event.venue,
    note: g.session ? answerStrings[lang].yourSession(g.session.name) : null,
    stamp: new Date(),
  });
  if (!text) return;
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "invitation.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function AnswerPage({ token }: { token: string }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem(LANG_KEY) === "en" ? "en" : "ar"));
  const s: AnswerStrings = answerStrings[lang];
  const [data, setData] = useState<AnswerData | null>(null);
  const [failed, setFailed] = useState<"not_found" | "rate" | "error" | null>(null);
  const [view, setView] = useState<View>("open");
  const [seats, setSeats] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noted, setNoted] = useState(false);

  useEffect(() => {
    document.title = "";
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute("href", "data:,");
    document.querySelector('link[rel="manifest"]')?.remove();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = s.lang;
    root.dir = s.dir;
    localStorage.setItem(LANG_KEY, lang);
  }, [lang, s]);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const d = await api<AnswerData>(`/api/answer/${encodeURIComponent(token)}`);
      setData(d);
      setStopped(d.stopped);
      setSeats(Math.min(Math.max(1, d.guest.seats), d.guest.seatsMax));
      setSessionId(d.sessions?.some((x) => x.id === d.guest.session?.id) ? d.guest.session!.id : null);
      const wantsStop = new URLSearchParams(window.location.search).get("stop") === "1";
      setView(wantsStop && !d.stopped ? "stopAsk" : viewOf(d.guest.answer));
    } catch (e) {
      setFailed(e instanceof ApiError && e.status === 404 ? "not_found" : e instanceof ApiError && e.status === 429 ? "rate" : "error");
    }
  }, [token]);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    if (!data) return;
    const o = data.organisation;
    applyBranding({ nameAr: o.nameAr, nameEn: o.nameEn, logo: o.logo, primary: o.primary, secondary: o.secondary });
    document.title = lang === "en" ? o.nameEn || o.nameAr : o.nameAr;
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon && o.logo) icon.href = o.logo;
  }, [data, lang]);

  async function answer(a: "attend" | "decline") {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        answer: a,
        ...(a === "attend" ? { seats } : {}),
        ...(a === "attend" && sessionId ? { sessionId } : {}),
        ...(a === "decline" && note.trim() ? { note: note.trim() } : {}),
      };
      const r = await api<{ answer: "attend" | "decline"; seats: number; seatsMax: number; sessionId?: string | null; noted?: boolean }>(
        `/api/answer/${encodeURIComponent(token)}`,
        { method: "POST", body },
      );
      setData((d) => {
        if (!d) return d;
        const session = d.sessions?.find((x) => x.id === r.sessionId) ?? (r.sessionId === d.guest.session?.id ? d.guest.session : null);
        return { ...d, guest: { ...d.guest, answer: r.answer, seats: r.seats, seatsMax: r.seatsMax, session: session ?? null } };
      });
      setSeats(Math.min(Math.max(1, r.seats), r.seatsMax));
      setNoted(Boolean(r.noted));
      if (r.noted) setNote("");
      setView(viewOf(r.answer));
      void window.scrollTo(0, 0);
    } catch (e) {
      if (e instanceof ApiError && e.code === "event_closed") setData((d) => (d ? { ...d, closed: true } : d));
      else if (e instanceof ApiError && e.code === "seats_out_of_range") {
        await load();
        setErr(s.seatsChanged);
      } else setErr(e instanceof ApiError && e.status === 429 ? s.tooMany : s.error);
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/answer/${encodeURIComponent(token)}/stop`, { method: "POST", body: {} });
      setStopped(true);
      setView("stopped");
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? s.tooMany : s.error);
    } finally {
      setBusy(false);
    }
  }

  const page = (mast: ReactNode, card: ReactNode, foot?: ReactNode) => (
    <div className="ans" dir={s.dir} lang={s.lang}>
      <header className="ans-head">
        <button type="button" className="ans-lang" lang={lang === "ar" ? "en" : "ar"} onClick={() => setLang(lang === "ar" ? "en" : "ar")}>
          {s.switchTo}
        </button>
        {mast}
      </header>
      <main className="ans-card">
        {card}
        {err && (
          <div className="notice err" role="alert">
            {err}
          </div>
        )}
      </main>
      {foot}
    </div>
  );

  if (!data)
    return page(
      null,
      failed ? (
        <Said title={failed === "not_found" ? s.notFoundTitle : failed === "rate" ? s.tooMany : s.error}>
          {failed === "not_found" ? (
            <p>{s.notFoundBody}</p>
          ) : (
            <button type="button" className="btn" onClick={() => void load()}>
              {s.retry}
            </button>
          )}
        </Said>
      ) : (
        <div className="spinner" aria-label={s.loading} />
      ),
    );

  const o = data.organisation;
  const g = data.guest;
  const orgName = lang === "en" ? o.nameEn || o.nameAr : o.nameAr;
  const eventName = lang === "en" ? data.event.nameEn || data.event.name : data.event.name;
  const max = Math.max(1, g.seatsMax);
  const sessions = data.sessions ?? [];
  const needsChoice = sessions.length > 0 && !sessionId;
  const change = (
    <button type="button" className="link" onClick={() => setView("open")}>
      {s.change}
    </button>
  );
  const backToAnswer = (
    <button type="button" className={view === "stopAsk" ? "btn" : "link"} onClick={() => setView(viewOf(g.answer))}>
      {s.back}
    </button>
  );

  const views: Record<View, () => ReactNode> = {
    open: () => (
      <>
        <Invitation data={data} eventName={eventName} lang={lang} s={s} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void answer("attend");
          }}
        >
          {sessions.length > 0 && (
            <fieldset className="ans-sessions">
              <legend>{s.chooseSession}</legend>
              {sessions.map((x) => (
                <label key={x.id}>
                  <input type="radio" name="session" value={x.id} checked={sessionId === x.id} onChange={() => setSessionId(x.id)} />
                  <bdi>{x.name}</bdi>
                  {x.startsAt && <small>{s.sessionAt(x.startsAt)}</small>}
                </label>
              ))}
            </fieldset>
          )}
          {max > 1 ? (
            <div className="ans-seats">
              <div>
                <b>{s.howMany}</b>
                <small>{s.upTo(max)}</small>
              </div>
              <div className="stepper" role="group" aria-label={s.howMany}>
                <button type="button" aria-label={s.seatsDown} disabled={seats <= 1} onClick={() => setSeats(seats - 1)}>
                  <Icon name="minus" />
                </button>
                <output aria-live="polite">{seats}</output>
                <button type="button" aria-label={s.seatsUp} disabled={seats >= max} onClick={() => setSeats(seats + 1)}>
                  <Icon name="plus" />
                </button>
              </div>
            </div>
          ) : (
            <p className="ans-one">{s.seatsAllotted(1)}</p>
          )}
          <div className="ans-bar">
            {needsChoice && <p role="status">{s.pickSession}</p>}
            <button className="btn primary" disabled={busy || needsChoice}>
              <Icon name="check" />
              {s.attend}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void answer("decline")}>
              {s.decline}
            </button>
          </div>
        </form>
      </>
    ),
    attended: () => (
      <Said icon="check" tone="ok" title={s.confirmedTitle}>
        <p>{s.seatsN(g.seats)}</p>
        <Facts data={data} lang={lang} s={s} />
        <div className="ans-next">
          {data.event.date && (
            <button type="button" className="btn" onClick={() => saveCalendar(token, data, eventName, lang)}>
              <Icon name="calendar" />
              {s.addToCalendar}
            </button>
          )}
          {data.event.venue && (
            <a className="btn" href={mapLink(data.event.venue)} target="_blank" rel="noopener noreferrer">
              <Icon name="pin" />
              {s.openMap}
            </a>
          )}
        </div>
        {change}
      </Said>
    ),
    declined: () => (
      <Said icon="heart" title={s.declinedTitle}>
        <p>{s.declinedSub}</p>
        {noted ? (
          <p role="status">{s.noteSent}</p>
        ) : (
          <form
            className="ans-note"
            onSubmit={(e) => {
              e.preventDefault();
              void answer("decline");
            }}
          >
            <label className="field">
              <span>{s.noteLabel}</span>
              <textarea
                className="input"
                rows={3}
                maxLength={ANSWER_NOTE_MAX}
                value={note}
                placeholder={s.notePlaceholder}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <button className="btn" disabled={busy || !note.trim()}>
              {s.noteSend}
            </button>
          </form>
        )}
        {change}
      </Said>
    ),
    stopAsk: () => (
      <Said icon="bell" title={s.stopConfirmTitle}>
        <p>{s.stopConfirmBody(orgName)}</p>
        <button type="button" className="btn primary" disabled={busy} onClick={stop}>
          {s.stopConfirm}
        </button>
        {backToAnswer}
      </Said>
    ),
    stopped: () => (
      <Said icon="bell" title={s.stoppedTitle}>
        <p>{s.stoppedBody(orgName)}</p>
        {backToAnswer}
      </Said>
    ),
  };
  const closed = data.closed && view !== "stopAsk" && view !== "stopped";

  return page(
    <>
      {o.logo && <img src={o.logo} alt="" />}
      <p>{orgName}</p>
    </>,
    closed ? (
      <>
        <Invitation data={data} eventName={eventName} lang={lang} s={s} />
        <div className="notice info">
          <b>{s.closedTitle}</b>
          <br />
          {g.answer ? s.closedYour(s.answerName[g.answer] ?? g.answer) : s.closedNone}
        </div>
      </>
    ) : (
      views[view]()
    ),
    <footer className="ans-foot">
      <p>{s.privateNote}</p>
      {stopped && view !== "stopped" && <p>{s.stoppedNote}</p>}
      {!stopped && view !== "stopAsk" && (
        <button type="button" onClick={() => setView("stopAsk")}>
          {s.stopAsk}
        </button>
      )}
      {__CHANGED_SOURCE_URL__ && (
        <p>
          <a href={__CHANGED_SOURCE_URL__}>{s.sourceCode}</a>
        </p>
      )}
    </footer>,
  );
}

function Said({ icon, tone, title, children }: { icon?: IconName; tone?: "ok"; title: string; children: ReactNode }) {
  return (
    <div className="ans-said">
      {icon && (
        <div className={`ans-seal${tone ? ` ${tone}` : ""}`}>
          <Icon name={icon} size={32} />
        </div>
      )}
      <h1>{title}</h1>
      {children}
    </div>
  );
}

type Told = { data: AnswerData; lang: Lang; s: AnswerStrings };

function Invitation({ data, eventName, lang, s }: Told & { eventName: string }) {
  return (
    <>
      <div className="ans-call">
        <p>{s.dearTitle}</p>
        <h1>
          <bdi>{addressName(data.guest.honorific, data.guest.name)}</bdi>
        </h1>
        <p>{s.invitedTo}</p>
        <h2>
          <bdi>{eventName}</bdi>
        </h2>
      </div>
      <Facts data={data} lang={lang} s={s} />
    </>
  );
}

function Facts({ data, lang, s }: Told) {
  const when = dayParts(data.event.date, lang);
  const session = data.guest.session;
  return (
    <div className="ans-facts">
      {when && (
        <div className="ans-day">
          <span>{when.weekday}</span>
          <b>{when.day}</b>
          <span>
            {when.month} {when.year}
          </span>
          <small>{when.hijri}</small>
        </div>
      )}
      {session && (
        <p>
          <Icon name="clock" size={18} />
          <span>
            {s.yourSession(session.name)}
            {session.startsAt && <small>{s.sessionAt(session.startsAt)}</small>}
          </span>
        </p>
      )}
      {data.event.venue && (
        <p>
          <Icon name="pin" size={18} />
          <bdi>{data.event.venue}</bdi>
        </p>
      )}
    </div>
  );
}
