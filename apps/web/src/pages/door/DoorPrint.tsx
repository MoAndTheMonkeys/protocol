import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { seatRuns } from "@protocol/domain";
import { t } from "../../strings.ts";
import { DEFAULT_LOGO } from "../../lib/brand.ts";
import type { Me } from "../../lib/data.ts";
import { fmtEventDate } from "../../lib/format.ts";
import { listSep, pick, typeName } from "../../lib/i18n.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { typedText, useDoor, type DoorEntry, type DoorList } from "../../lib/seating.ts";
import { PageHead } from "../../kit.tsx";
import { ErrorBox, Icon, Loading } from "../../ui.tsx";
import { Avatar, CatDot, fullName } from "../seating/bits.tsx";
import { cardWords, doorStop, useDoorChoice, zoneLabel } from "./choice.tsx";
import "../../styles-door-print.css";

type PrintGuest = {
  no: number;
  name: string;
  avatarName: string;
  photoUrl: string | null;
  color: string | undefined;
  position: string | null;
  place: string;
  label: string | null;
  seats: number;
  last4: string | null;
};
type PrintRow = { guestId: string; zoneId: string | null; part: number; numbers: string; guest: PrintGuest | null };
type PrintPage = { kind: "list" | "noseat"; first: boolean; rows: PrintRow[] };

function printContent(d: DoorList) {
  const types = new Map(d.types.map((type) => [type.id, type]));
  const zones = new Map(d.zones.map((zone) => [zone.id, zone]));
  const printRows = (entries: DoorEntry[], kind: PrintPage["kind"]): PrintRow[] =>
    entries.flatMap((e, i) => {
      const zone = e.zoneId ? zones.get(e.zoneId) : undefined;
      const type = e.typeId ? types.get(e.typeId) : undefined;
      const guest = {
        no: i + 1,
        name: fullName(e),
        avatarName: e.name,
        photoUrl: e.photoUrl,
        color: type?.color,
        position: e.position,
        place: kind === "noseat" ? (type ? typeName(type) : "") : zoneLabel(e, zone, d.hall),
        label: kind === "list" && zone?.label ? typedText(zone.label) : null,
        seats: e.seats,
        last4: e.last4,
      };
      const runs = seatRuns(e.seatNos);
      const size = runs.some((run) => run.length > 8) ? 48 : 60;
      const prefix = zone?.tableNo != null ? `${e.seatNos.length > 1 ? cardWords().seats : cardWords().seat} ` : "";
      return Array.from({ length: Math.max(1, Math.ceil(runs.length / size)) }, (_, part) => {
        const numbers = runs
          .slice(part * size, (part + 1) * size)
          .map((run) => `⁦${run}⁩`)
          .join(listSep);
        return {
          guestId: e.guestId,
          zoneId: e.zoneId,
          part,
          numbers: part === 0 && numbers ? prefix + numbers : numbers,
          guest: part === 0 ? guest : null,
        };
      });
    });
  return {
    title: pick(d.event.nameAr, d.event.nameEn),
    date: d.event.startsOn,
    session: d.session?.name ?? "",
    column: d.hall.tableWord !== null ? t.doorTable(t.tw(d.hall.tableWord, d.hall.tableWordEn)) : t.doorZone,
    guests: d.entries.length,
    seats: d.entries.reduce((n, e) => n + e.seats, 0),
    list: printRows(d.entries, "list"),
    noseat: printRows(d.noSeat, "noseat"),
  };
}

function measurePage(page: HTMLElement) {
  const article = page.getBoundingClientRect();
  const head = page.querySelector("thead")!.getBoundingClientRect();
  const foot = page.querySelector("footer")!.getBoundingClientRect();
  const collapsedBordersPx = 2;
  const room = article.bottom - parseFloat(getComputedStyle(page).paddingBottom) - foot.height - head.bottom - collapsedBordersPx;
  return { room, heights: Array.from(page.querySelectorAll("tbody tr"), (row) => row.getBoundingClientRect().height) };
}

function pagesOf(kind: PrintPage["kind"], rows: PrintRow[], first: ReturnType<typeof measurePage>, more: number): PrintPage[] {
  let page: PrintPage = { kind, first: true, rows: [] };
  const pages = [page];
  let room = first.room;
  rows.forEach((row, i) => {
    const height = first.heights[i]!;
    if (height > room && (page.rows.length || (page.first && more > room))) {
      page = { kind, first: false, rows: [] };
      pages.push(page);
      room = more;
    }
    page.rows.push(row);
    room -= height;
  });
  return pages;
}

export function DoorPrint({ eventId, me }: { eventId: string; me: Me }) {
  const choice = useDoorChoice(eventId);
  const door = useDoor(eventId, choice.hall?.id ?? null, choice.session?.id ?? null, printContent);
  const box = useRef<HTMLDivElement>(null);
  const probes = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [pagination, setPagination] = useState<{ source: ReturnType<typeof printContent>; pages: PrintPage[] }>();
  const d = door.query.data;
  const ready = Boolean(d);
  useTitle(t.doorPrintTitle);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / 794)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);
  const b = me.branding;
  const brandName = pick(b.nameAr, b.nameEn);
  const hallName = choice.hall ? pick(choice.hall.name, choice.hall.nameEn) : "";
  const hallSession = [hallName, d?.session].filter(Boolean).join(" · ");
  const where = [hallSession, d?.date ? fmtEventDate(d.date) : ""].filter(Boolean).join(" · ");
  const pages = pagination?.pages ?? [];
  useLayoutEffect(() => {
    if (!d || !probes.current) return;
    const [list, listMore, noseat, noseatMore] = Array.from(probes.current.querySelectorAll("article"));
    if (!list || !listMore || !noseat || !noseatMore) return;
    const update = () => {
      if (!list.clientHeight) return;
      const next = [
        ...pagesOf("list", d.list, measurePage(list), measurePage(listMore).room),
        ...pagesOf("noseat", d.noseat, measurePage(noseat), measurePage(noseatMore).room),
      ];
      setPagination((prev) =>
        prev?.source === d && prev.pages.length === next.length && prev.pages.every((page, i) => page.rows.length === next[i]?.rows.length)
          ? prev
          : { source: d, pages: next },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    probes.current.querySelectorAll("header, table, footer, .sx-a4note").forEach((el) => observer.observe(el));
    document.fonts.addEventListener("loadingdone", update);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", update);
    };
  }, [d, where, brandName, b.logo]);

  const stop = doorStop(choice, door.query.error, t.doorPrintTitle, t.loadWhat.doorPrint);
  if (stop || !choice.hall) return stop;

  const subHall = choice.hall;
  const sheet = (pg: PrintPage, measure: boolean, pi: number) => {
    if (!d) return null;
    const { kind, first } = pg;
    return (
      <article
        className={measure ? "sx-a4probe" : "sx-a4"}
        style={measure ? undefined : { transform: `scale(${scale})` }}
        aria-label={measure ? undefined : t.pageOf(pi + 1, pages.length)}
        data-kind={kind}
      >
        {kind === "list" && first ? (
          <header className="sx-a4head">
            <img src={b.logo ?? DEFAULT_LOGO} alt="" />
            <div>
              <b>{brandName}</b>
              <h2>{d.title}</h2>
              <p>{where}</p>
            </div>
            <dl>
              <div>
                <dt>{t.doorGuests}</dt>
                <dd>{d.guests}</dd>
              </div>
              <div>
                <dt>{t.doorSeats}</dt>
                <dd>{d.seats}</dd>
              </div>
            </dl>
          </header>
        ) : (
          <header className="sx-a4mini">
            <b>{kind === "noseat" ? t.doorNoSeatTitle : hallSession}</b>
            <span>{d.title}</span>
          </header>
        )}
        {kind === "noseat" && first && <p className="sx-a4note">{d.noseat.length ? t.doorNoSeatNote : t.doorNoSeatNone}</p>}
        {(measure || pg.rows.length > 0) && (
          <table className="sx-a4table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th className="pic">
                  <span className="sr-only">{t.photoLabel}</span>
                </th>
                <th>{t.doorName}</th>
                <th>{t.doorPosition}</th>
                <th>{kind === "noseat" ? t.doorCategory : d.column}</th>
                <th className="num">{t.doorSeats}</th>
                <th className="ph">{t.doorPhone4}</th>
                <th className="tick">{t.doorIn}</th>
              </tr>
            </thead>
            <tbody>
              {pg.rows.map(({ guestId, zoneId, part, numbers, guest }, i) => {
                const key = `${guestId}:${part}`;
                if (!guest)
                  return (
                    <tr key={key}>
                      <td colSpan={4} />
                      <td className="zn">
                        {t.doorSeatsContinued}
                        <small>{numbers}</small>
                      </td>
                      <td colSpan={3} />
                    </tr>
                  );
                const newZone = kind === "list" && (i === 0 || pg.rows[i - 1]?.zoneId !== zoneId);
                return (
                  <tr key={key} className={newZone ? "zstart" : ""}>
                    <td className="num">{guest.no}</td>
                    <td className="pic">
                      <Avatar name={guest.avatarName} color={guest.color} photoUrl={measure ? null : guest.photoUrl} size={34} />
                    </td>
                    <td className="nm">{guest.name}</td>
                    <td className="ps">{guest.position ?? ""}</td>
                    <td className="zn">
                      <CatDot color={guest.color} />
                      {guest.place}
                      {numbers && <small>{numbers}</small>}
                      {guest.label && <small className="sx-tlabel">{guest.label}</small>}
                    </td>
                    <td className="num">{guest.seats}</td>
                    <td className="ph" dir="ltr">
                      {guest.last4 ? `•••• ${guest.last4}` : ""}
                    </td>
                    <td className="tick">
                      <span className="box" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!measure && kind === "list" && d.guests === 0 && <p className="empty">{t.doorEmpty}</p>}
        <footer className="sx-a4foot">
          <span>{t.pageOf(pi + 1, pages.length)}</span>
          <span>{t.doorConfidential}</span>
        </footer>
      </article>
    );
  };

  return (
    <main className="page wide sx-door">
      <div className="noprint">
        <PageHead
          title={t.doorPrintTitle}
          parts={[t.doorPrintSub(subHall.tableWord !== null ? t.tw(subHall.tableWord, subHall.tableWordEn) : null)]}
          actions={
            <div className="sx-actions">
              <a className="btn small" href={`/e/${eventId}/door`} onClick={linkClick}>
                <Icon name="list" />
                <span>{t.doorPhoneNav}</span>
              </a>
              <button className="btn primary small" disabled={!pages.length} onClick={() => window.print()}>
                <Icon name="print" />
                {t.doorPrintN(pages.length)}
              </button>
            </div>
          }
        />
        {choice.pickers}
      </div>
      {!d ? (
        door.query.isError ? (
          <ErrorBox what={t.loadWhat.doorPrint} onRetry={() => void Promise.all([choice.halls.refetch(), door.query.refetch()])} />
        ) : (
          <Loading />
        )
      ) : (
        <div ref={box} className="sx-a4s">
          {pages.map((pg, pi) => (
            <div key={pi} className="sx-a4wrap" style={{ width: 794 * scale, height: 1123 * scale }}>
              {sheet(pg, false, pi)}
            </div>
          ))}
        </div>
      )}
      {d && (
        <div ref={probes} className="sx-a4measure noprint" aria-hidden="true">
          {sheet({ kind: "list", first: true, rows: d.list }, true, 0)}
          {sheet({ kind: "list", first: false, rows: [] }, true, 0)}
          {sheet({ kind: "noseat", first: true, rows: d.noseat }, true, 0)}
          {sheet({ kind: "noseat", first: false, rows: [] }, true, 0)}
        </div>
      )}
    </main>
  );
}
