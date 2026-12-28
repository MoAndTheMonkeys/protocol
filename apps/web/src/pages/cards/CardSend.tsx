import { useEffect, useMemo, useRef, useState } from "react";
import { can, cardForSession, isolateRtl, isReadOnlyEvent, type Guest } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { CH, CW, drawCard } from "../../lib/cardRender.ts";
import { useEvent, useGuests, type Me } from "../../lib/data.ts";
import { evName, isEn, pick, typeName } from "../../lib/i18n.ts";
import { makePdf, type PdfPage } from "../../lib/pdf.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { cardLinks, placeText, useBoardsOnce, useCard, useHalls, zoneTitleIn } from "../../lib/seating.ts";
import { Notice, PageHead } from "../../kit.tsx";
import { EventUnavailable, Icon, isNotFound, PageError, PageLoading } from "../../ui.tsx";
import { fullName, Pick } from "../seating/bits.tsx";
import { asGuest, CardCanvas, cardArt, LangPick, type CardLang } from "./CardCanvas.tsx";
import "../../styles-cards.css";

const MAX_FILE_PAGES = 300;
const SHARE_CHOICES = 300;
const PDF_PAGE_SCALE = 2 / 3;
const BYTES_PER_MB = 1048576;
const ALL = "all";
type Filter = { type: string; status: "confirmed" | "all"; session: string; hall: string };
type MadeFile = { url: string; name: string; size: number; pages: number; links: number };

function pdfNamePart(text: string): string {
  const safe = text.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
  return [...safe]
    .slice(0, 24)
    .join("")
    .replace(/^-+|-+$/g, "");
}

function useHeldUntil<T>(value: T, changeKey: string): T {
  const held = useRef({ changeKey, value });
  if (held.current.changeKey !== changeKey) held.current = { changeKey, value };
  return held.current.value;
}

const jpegOf = (cv: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((done, fail) => cv.toBlob((b) => (b ? done(b) : fail(new Error("encode"))), "image/jpeg", quality));

export function CardSend({ eventId, me }: { eventId: string; me: Me }) {
  const ev = useEvent(eventId);
  const card = useCard(eventId);
  const guests = useGuests(eventId);
  const [f, setF] = useState<Filter>({ type: ALL, status: "confirmed", session: ALL, hall: ALL });
  const set = (p: Partial<Filter>) => setF({ ...f, ...p });
  const [lang, setLang] = useState<CardLang>(isEn ? "en" : "ar");
  const readsSeating = can(me.role!, "seating.read");
  const sessions = ev.data?.sessions ?? [];
  const selectedSession = f.session === ALL ? null : f.session;
  const halls = useHalls(eventId, { enabled: readsSeating }).data?.halls ?? [];
  const [openedAt] = useState(() => Date.now());
  const sessionKeys: (string | null)[] = selectedSession ? [selectedSession] : sessions.length ? sessions.map((x) => x.id) : [null];
  const placesOn = Boolean(card.data?.layout.showPlace) && readsSeating && Boolean(ev.data);
  const needBoards = readsSeating && Boolean(ev.data) && (placesOn || selectedSession !== null || f.hall !== ALL);
  const boards = useBoardsOnce(eventId, sessionKeys, needBoards, openedAt);
  const placesFailed = needBoards && boards.some((q) => q.isError);
  const placesWaiting = needBoards && !placesFailed && boards.some((q) => !q.data);
  const loadedBoards = useHeldUntil(boards, `${sessionKeys.join()}|${boards.map((q) => q.dataUpdatedAt).join()}`);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [files, setFiles] = useState<MadeFile[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [one, setOne] = useState("");
  const [shared, setShared] = useState<string | null>(null);
  useTitle(`${t.cardsPdfTitle}: ${evName(ev.data)}`);
  useEffect(() => () => files.forEach((x) => URL.revokeObjectURL(x.url)), [files]);
  useEffect(() => setFiles([]), [f.type, f.status, f.session, f.hall, lang]);

  const list = useMemo(() => {
    const hallsOf = new Map<string, string[]>();
    for (const q of loadedBoards)
      for (const p of q.data?.places ?? []) hallsOf.set(p.guestId, [...(hallsOf.get(p.guestId) ?? []), p.hallId]);
    return guests.guests
      .filter(
        (g) =>
          g.status !== "declined" &&
          (f.type === ALL || g.typeId === f.type) &&
          (f.status === ALL || g.status === "confirmed") &&
          (selectedSession === null || g.sessionId === selectedSession || hallsOf.has(g.id)) &&
          (f.hall === ALL || Boolean(hallsOf.get(g.id)?.includes(f.hall))),
      )
      .sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name, "ar"));
  }, [guests.guests, f, selectedSession, loadedBoards]);

  if (ev.isLoading || card.isLoading || guests.query.isLoading) return <PageLoading />;
  if (isNotFound(ev.error, card.error, guests.query.error)) return <EventUnavailable />;
  if (!ev.data || !card.data) return <PageError title={t.cardsPdfTitle} what={t.loadWhat.cards} onRetry={() => void card.refetch()} />;
  const design = card.data;
  const { types } = ev.data;
  const bgUrl = design.background?.url ?? null;
  const closed = isReadOnlyEvent(ev.data.status);
  const parts = Math.ceil(list.length / MAX_FILE_PAGES);
  const waitsForPlaces = placesWaiting || placesFailed;

  const placeOf = (g: Guest): string | null => {
    if (!placesOn) return null;
    const ownFirst = [...sessionKeys].sort((a, b) => Number(b === g.sessionId) - Number(a === g.sessionId));
    for (const sid of ownFirst) {
      const b = boards[sessionKeys.indexOf(sid)]?.data;
      const p = b?.places?.find((x) => x.guestId === g.id);
      if (!b || !p || (f.hall !== ALL && p.hallId !== f.hall)) continue;
      const hall = b.halls.find((h) => h.id === p.hallId);
      const zone = hall?.zones.find((z) => z.id === p.zoneId);
      if (!hall || !zone) continue;
      const words = t.cardWords[lang];
      const where = placeText({ name: zoneTitleIn(lang, zone, hall), tableNo: zone.tableNo }, p.seatNos, words);
      const hallName = lang === "en" ? isolateRtl(hall.nameEn || hall.name) : hall.name;
      return b.halls.length > 1 ? `${hallName}${words.sep}${where}` : where;
    }
    return null;
  };
  const layoutOf = (g: Guest) => cardForSession(design.layout, sessions, selectedSession, g.sessionId);
  async function pen() {
    const art = await cardArt(design, bgUrl, me.branding);
    const cv = document.createElement("canvas");
    const draw = (g: Guest, answer: string | null, scale: number) =>
      drawCard(
        cv,
        {
          ...art,
          font: design.font,
          layout: layoutOf(g),
          brand: me.branding,
          guest: asGuest(g, placeOf(g)),
          lang,
          words: t.cardWords[lang],
          links: { answer },
        },
        scale,
      );
    return { cv, draw };
  }
  const fileStem = () => {
    const chosen =
      sessions.find((x) => x.id === selectedSession)?.name ??
      halls.find((x) => x.id === f.hall)?.name ??
      types.filter((x) => x.id === f.type).map(typeName)[0] ??
      (f.status === "confirmed" ? t.seatConfirmedOnly : t.cardsAllSessions);
    return [pdfNamePart(evName(ev.data)), pdfNamePart(chosen), eventId].filter(Boolean).join("-");
  };

  async function makeAll() {
    setErr(null);
    setFiles([]);
    const made: MadeFile[] = [];
    setBusy({ done: 0, total: list.length });
    try {
      const { cv, draw } = await pen();
      for (let from = 0; from < list.length; from += MAX_FILE_PAGES) {
        const chunk = list.slice(from, from + MAX_FILE_PAGES);
        const { links } = await cardLinks(
          eventId,
          chunk.map((g) => g.id),
        );
        const pages: PdfPage[] = [];
        for (const [i, g] of chunk.entries()) {
          const boxes = draw(g, links[g.id] ?? null, PDF_PAGE_SCALE);
          const jpeg = new Uint8Array(await (await jpegOf(cv, 0.82)).arrayBuffer());
          pages.push({ jpeg, pxW: cv.width, pxH: cv.height, links: boxes });
          if (i % 4 === 3) {
            setBusy({ done: from + i + 1, total: list.length });
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        const blob = new Blob([makePdf(pages, CW, CH, t.cardsFileTitle, lang) as BlobPart], { type: "application/pdf" });
        const part = parts > 1 ? `-${from / MAX_FILE_PAGES + 1}` : "";
        made.push({
          url: URL.createObjectURL(blob),
          name: `cards-${fileStem()}${part}.pdf`,
          size: blob.size,
          pages: pages.length,
          links: pages.reduce((n, p) => n + p.links.length, 0),
        });
      }
      setFiles(made);
    } catch (e) {
      for (const file of made) URL.revokeObjectURL(file.url);
      setErr(e instanceof ApiError && e.code === "event_closed" ? t.closedAttempt : t.errorGeneric);
    } finally {
      setBusy(null);
    }
  }

  async function sharePicture() {
    setShared(null);
    const g = list.find((x) => x.id === one) ?? list[0];
    if (!g) return;
    const { cv, draw } = await pen();
    draw(g, null, 1);
    const blob = await jpegOf(cv, 0.9);
    const file = new File([blob], "card.jpg", { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        setShared(t.cardShareOpened);
        return;
      } catch {}
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    setShared(t.cardShareDownloaded);
  }

  const locked = Boolean(busy);
  return (
    <main className="page wide sx-cardsend">
      <PageHead
        title={t.cardsPdfTitle}
        parts={[t.cardsPdfSub]}
        actions={
          <a className="btn small" href={`/e/${eventId}/card`} onClick={linkClick}>
            <Icon name="palette" />
            {t.cardEdit}
          </a>
        }
      />
      {closed ? <Notice tone="info">{t.cardsClosed}</Notice> : !design.version && <Notice tone="warn">{t.cardNotDesigned}</Notice>}
      <section className="card sx-pdfcard">
        <div className="filters">
          <Pick
            label={t.seatFilterType}
            value={f.type}
            disabled={locked}
            onPick={(type) => set({ type })}
            options={[[ALL, t.seatAllTypes], ...types.map((c) => [c.id, typeName(c)] as const)]}
          />
          <Pick
            label={t.seatFilterStatus}
            value={f.status}
            disabled={locked}
            onPick={(status) => set({ status })}
            options={[
              ["confirmed", t.seatConfirmedOnly],
              [ALL, t.cardsAnyStatus],
            ]}
          />
          {sessions.length > 0 && (
            <Pick
              label={t.seatSession}
              value={f.session}
              disabled={locked}
              onPick={(session) => set({ session })}
              options={[[ALL, t.cardsAllSessions], ...sessions.map((x) => [x.id, x.name] as const)]}
            />
          )}
          {halls.length > 0 && (
            <Pick
              label={t.seatHall}
              value={f.hall}
              disabled={locked}
              onPick={(hall) => set({ hall })}
              options={[[ALL, t.cardsAllHalls], ...halls.map((h) => [h.id, pick(h.name, h.nameEn)] as const)]}
            />
          )}
          <LangPick lang={lang} disabled={locked} onPick={setLang} />
        </div>
        <div className="sx-pdfline">
          <div>
            <b>{t.seatGuestsN(list.length)}</b>
            {parts > 0 && <small>{parts > 1 ? t.cardsFiles(parts, MAX_FILE_PAGES) : t.cardsOneFile(list.length)}</small>}
          </div>
          <button className="btn primary" disabled={!list.length || locked || closed || waitsForPlaces} onClick={() => void makeAll()}>
            <Icon name="report" />
            {busy ? t.pageOf(busy.done, busy.total) : t.cardsMake}
          </button>
        </div>
        {placesWaiting && (
          <p className="sx-note" role="status">
            {t.cardPlacesLoading}
          </p>
        )}
        {placesFailed && (
          <Notice tone="err">
            {t.cardPlacesFailed}{" "}
            <button className="link" onClick={() => boards.forEach((q) => q.isError && void q.refetch())}>
              {t.retry}
            </button>
          </Notice>
        )}
        {busy && (
          <div className="progress">
            <i style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} />
          </div>
        )}
        {err && <Notice tone="err">{err}</Notice>}
        {files.map((x) => (
          <div key={x.url} className="notice ok sx-file" data-pages={x.pages} data-links={x.links}>
            <span>{t.cardsReady(x.pages, (x.size / BYTES_PER_MB).toFixed(1))}</span>
            <a className="btn small" href={x.url} download={x.name}>
              <Icon name="download" />
              {t.download}
            </a>
            <a className="btn small" href={x.url} target="_blank" rel="noreferrer">
              {t.open}
            </a>
          </div>
        ))}
        <p className="sx-note">{list.length > 0 && !files.length && !locked && !closed ? t.cardsPrepareHint : t.cardsLinksNote}</p>
        <div className="sx-thumbs">
          {list.slice(0, 6).map((g) => (
            <CardCanvas
              key={g.id}
              draft={{ font: design.font, layout: layoutOf(g) }}
              brand={me.branding}
              guest={asGuest(g, placeOf(g))}
              lang={lang}
              bgUrl={bgUrl}
              scale={0.25}
              className="sx-thumb"
              label={t.cardOf(fullName(g))}
            />
          ))}
        </div>
      </section>

      <h2 className="section-title">{t.cardShareTitle}</h2>
      <div className="sx-shareline">
        <select className="input" value={one || list[0]?.id || ""} onChange={(e) => setOne(e.target.value)} aria-label={t.cardShareGuest}>
          {list.slice(0, SHARE_CHOICES).map((g) => (
            <option key={g.id} value={g.id}>
              {fullName(g)}
            </option>
          ))}
        </select>
        <button className="btn" disabled={!list.length || waitsForPlaces} onClick={() => void sharePicture()}>
          <Icon name="whatsapp" />
          {t.cardShare}
        </button>
      </div>
      {shared && (
        <p className="sx-note" role="status">
          {shared}
        </p>
      )}
    </main>
  );
}
