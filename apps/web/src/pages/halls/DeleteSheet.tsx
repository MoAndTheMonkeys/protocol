import { useState } from "react";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { listSep } from "../../lib/i18n.ts";
import { useBoardsOnce, zoneTitle } from "../../lib/seating.ts";
import { Sheet } from "../../ui.tsx";
import { MoveList } from "../seating/groups.tsx";
import { Field, KeptNote } from "./fields.tsx";
import { codeOf, errText, hallName, useVenue, wordsOf, type Place, type Send } from "./venue.ts";

export type Removal = Place & { guests: number };
type Room = { free: number; need: number };
type MoveOver = { to: string; sessions: (Room & { sessionId: string | null })[] };

export function DeleteSheet({
  what,
  send,
  onClose,
  onDone,
  onError,
}: {
  what: Removal;
  send: Send;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (e: unknown) => void;
}) {
  const { eventId, halls, sessions, refresh } = useVenue();
  const [moveTo, setMoveTo] = useState("");
  const [over, setOver] = useState<MoveOver | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const zone = what.kind === "zone" ? what.zone : null;
  const hallOf = (zoneId: string) => halls.find((h) => h.zones.some((z) => z.id === zoneId));
  const ownHall = zone ? halls.find((h) => h.id === zone.hallId) : undefined;
  const w = wordsOf(ownHall);
  const sessionKeys = sessions.length ? sessions.map((x) => x.id) : [null];
  const boards = useBoardsOnce(eventId, sessionKeys, Boolean(zone), openedAt);
  const usageIn = (zoneId: string) => boards.map((q) => q.data?.halls.flatMap((h) => h.zones).find((z) => z.id === zoneId)?.usage);
  const need = zone ? usageIn(zone.id).map((u) => u?.held ?? 0) : [];
  const tightestRoom = (zoneId: string): Room | null =>
    usageIn(zoneId)
      .flatMap((u, i): Room[] => (u && need[i] ? [{ free: u.free, need: need[i] }] : []))
      .reduce<Room | null>((worst, r) => (!worst || r.free - r.need < worst.free - worst.need ? r : worst), null);
  const targetHalls = zone ? halls.filter((h) => h.zones.some((z) => z.id !== zone.id)) : [];
  const [hallPick, setHallPick] = useState(ownHall?.id ?? "");
  const shownHall = targetHalls.find((h) => h.id === hallPick) ?? targetHalls[0];

  const run = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true);
    setNote(null);
    try {
      await send(what, body);
      onDone(msg);
    } catch (e) {
      if (e instanceof ApiError && e.code === "over_capacity" && Array.isArray(e.body.sessions))
        setOver({ to: String(body.moveTo), sessions: e.body.sessions as MoveOver["sessions"] });
      else if (codeOf(e) === "target_gone") {
        setOver(null);
        setMoveTo("");
        setNote(errText(e));
        refresh();
      } else onError(e);
    } finally {
      setBusy(false);
    }
  };
  const moved = zone?.tableNo !== null && w ? t.tableMovedDeleted(what.guests, w) : t.zoneMovedDeleted(what.guests);
  const overAsk = ({ to, sessions: tight }: MoveOver) => {
    const hall = hallOf(to);
    const target = hall?.zones.find((z) => z.id === to);
    const lines = tight.map((x) => t.moveOverSession(sessions.find((s) => s.id === x.sessionId)?.name ?? null, x.free, x.need));
    return t.moveOverAsk(target ? zoneTitle(target, hall) : "", lines.join(listSep), wordsOf(hall));
  };
  return (
    <Sheet title={what.kind === "hall" ? t.hallDelete : w ? t.tableDelete(w) : t.zoneDelete} onClose={onClose}>
      <p className="sub">
        {what.kind === "hall"
          ? t.hallInUse(hallName(what.hall), what.guests)
          : w
            ? t.tableInUse(zoneTitle(what.zone, ownHall), w, what.guests)
            : t.zoneInUse(zoneTitle(what.zone, ownHall), what.guests)}
      </p>
      <KeptNote text={note} />
      {zone && !over && (
        <>
          <p className="lbl">{t.zoneMoveTo(what.guests)}</p>
          {targetHalls.length > 1 && (
            <div className="sx-movepick">
              <Field label={t.moveInHall}>
                <select
                  className="input"
                  value={shownHall?.id ?? ""}
                  onChange={(e) => {
                    setHallPick(e.target.value);
                    setMoveTo("");
                  }}
                >
                  {targetHalls.map((h) => (
                    <option key={h.id} value={h.id}>
                      {hallName(h)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {shownHall && (
            <MoveList
              hall={shownHall}
              zones={shownHall.zones.filter((z) => z.id !== zone.id)}
              chosen={moveTo}
              room={(z) => {
                const r = tightestRoom(z.id);
                return r && { text: t.moveFree(r.free, r.need, wordsOf(shownHall)), over: r.free < r.need };
              }}
              onPick={(z) => setMoveTo(z.id)}
            />
          )}
          <div className="row-actions">
            <button className="btn primary" disabled={!moveTo || busy} onClick={() => void run({ moveTo }, moved)}>
              {w ? t.tableMoveAndDelete(w, what.guests) : t.zoneMoveAndDelete(what.guests)}
            </button>
          </div>
        </>
      )}
      {zone && over && (
        <div className="notice warn" role="alert">
          <b>{t.moveOverTitle}</b> {overAsk(over)}
          <div className="row-actions">
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => void run({ moveTo: over.to, allowOver: { from: zone.id, to: over.to, sessions: over.sessions } }, moved)}
            >
              {t.moveAnyway}
            </button>
            <button className="btn" disabled={busy} onClick={() => setOver(null)}>
              {t.seatChooseOther(w)}
            </button>
          </div>
        </div>
      )}
      <div className="row-actions">
        <button
          className="btn danger"
          disabled={busy}
          onClick={() => void run({ confirm: true }, what.kind === "hall" ? t.hallDeleted : w ? t.tableDeleted(w) : t.zoneDeleted)}
        >
          {t.deleteTakeOff(what.guests)}
        </button>
        <button className="btn" onClick={onClose}>
          {t.cancel}
        </button>
      </div>
    </Sheet>
  );
}
