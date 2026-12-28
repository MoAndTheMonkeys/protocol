import { memo, type CSSProperties } from "react";
import type { DetailDef, EventDetail, Guest, MessageView } from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel, fmtDetail } from "../../details.tsx";
import type { SaveState } from "../../lib/unsaved.ts";
import { aboveAllotment } from "../../lib/guestList.ts";
import { listSep, typeName } from "../../lib/i18n.ts";
import { Icon, Stars, StatusTag } from "../../ui.tsx";
import { MsgPill } from "../invites/parts.tsx";
import { hasAddress, type NoteDraft } from "./useGuestList.ts";

export type RowLook = {
  types: Map<string, EventDetail["types"][number]>;
  sessions: Map<string, string>;
  details: DetailDef[];
  selects: boolean;
  phones: boolean;
};

export const rowLook = (event: EventDetail, selects: boolean, phones: boolean): RowLook => ({
  types: new Map(event.types.map((x) => [x.id, x])),
  sessions: new Map(event.sessions.map((x) => [x.id, x.name])),
  details: event.details.filter((d) => d.show.list),
  selects,
  phones,
});

export function ContactLinks({ phone, named }: { phone: string; named: boolean }) {
  const whatsapp = `https://wa.me/${phone.replace(/^0/, "966").replace(/^\+/, "")}`;
  return (
    <>
      <a className={named ? "btn" : "iconlink"} href={`tel:${phone}`} aria-label={`${t.call} ${phone}`} title={phone}>
        <Icon name="phone" size={named ? 20 : 18} />
        {named && <span dir="ltr">{phone}</span>}
      </a>
      <a
        className={named ? "btn" : "iconlink"}
        href={whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t.whatsapp}
        title={t.whatsapp}
      >
        <Icon name="whatsapp" size={named ? 20 : 18} />
        {named && t.whatsapp}
      </a>
    </>
  );
}

function Flag({ children, ...more }: { children: string; "data-above-allotment"?: string }) {
  return (
    <span className="flag" {...more}>
      <Icon name="flag" size={13} />
      {children}
    </span>
  );
}

const GuestRow = memo(function GuestRow({
  g,
  look,
  open,
  flash,
  notSaved,
  choosing,
  selected,
  msg,
  stopped,
  onRow,
  onSelect,
}: {
  g: Guest;
  look: RowLook;
  open: boolean;
  flash: boolean;
  notSaved: string | null;
  choosing: boolean;
  selected: boolean;
  msg: MessageView | undefined;
  stopped: boolean;
  onRow: (g: Guest, byKeyboard: boolean) => void;
  onSelect: (id: string) => void;
}) {
  const allotted = aboveAllotment(g);
  const type = g.typeId ? look.types.get(g.typeId) : undefined;
  const session = g.sessionId ? look.sessions.get(g.sessionId) : undefined;
  const role = [g.position, g.entity].filter(Boolean).join(listSep);
  const noAddress = !hasAddress(g);
  return (
    <li id={`guest-${g.id}`} data-guest={g.id} className={`guest${open ? " open" : ""}${flash ? " flash" : ""}${selected ? " sel" : ""}`}>
      {look.selects && (
        <label className="gpick">
          <input type="checkbox" checked={selected} disabled={stopped || noAddress} aria-label={g.name} onChange={() => onSelect(g.id)} />
        </label>
      )}
      <button type="button" className="row gcols" aria-expanded={open} onClick={(e) => onRow(g, e.detail === 0)}>
        <span className="who">
          <span className="name">
            {g.honorific && <small>{g.honorific} </small>}
            {g.name}
          </span>
          {role && <span className="pos">{role}</span>}
          {look.details
            .filter((d) => g.details[d.id] !== undefined)
            .map((d) => (
              <span key={d.id} className="dval">
                <b>{detailLabel(d)}:</b> {fmtDetail(d, g.details[d.id])}
              </span>
            ))}
          {allotted !== null && <Flag data-above-allotment="">{t.aboveAllotment(allotted)}</Flag>}
        </span>
        <span className="c-status">
          <StatusTag status={g.status} />
          {notSaved && <span className="dot off" role="img" aria-label={notSaved} />}
        </span>
        <span className="c-session">{session}</span>
        <span className="c-seats" role="img" aria-label={t.seatsN(g.seats)}>
          <Icon name="seat" size={15} />
          {g.seats}
        </span>
        <span className="c-type">
          {type && (
            <span className="typetag" style={{ "--c": type.color } as CSSProperties}>
              <i />
              {typeName(type)}
            </span>
          )}
        </span>
        <span className="c-stars">
          <Stars n={g.stars} />
        </span>
        <span className="c-invite">
          <MsgPill m={msg} />
          {g.needsCall && <Flag>{t.needsCall}</Flag>}
          {stopped && <span className="ms failed">{t.stoppedMessages}</span>}
          {choosing && noAddress && <span className="ms">{t.failReason.no_phone}</span>}
        </span>
      </button>
      {look.phones && <span className="gcontact">{g.phone && <ContactLinks phone={g.phone} named={false} />}</span>}
    </li>
  );
});

const NOT_SAVED: readonly SaveState["state"][] = ["conflict", "failed", "closed"];

function notSavedWord(g: Guest, draft: NoteDraft | undefined, save: SaveState | undefined): string | null {
  if (draft && draft.value.trim() !== (g.notes ?? "")) return t.noteUnsaved;
  return save && NOT_SAVED.includes(save.state) ? t.saveFailed : null;
}

export const GuestRows = memo(function GuestRows({
  rows,
  look,
  openId,
  flash,
  drafts,
  saves,
  choosing,
  selected,
  latest,
  stopped,
  onRow,
  onSelect,
}: {
  rows: Guest[];
  look: RowLook;
  openId: string | null;
  flash: ReadonlySet<string>;
  drafts: Record<string, NoteDraft | undefined>;
  saves: Record<string, SaveState>;
  choosing: boolean;
  selected: ReadonlySet<string>;
  latest: ReadonlyMap<string, MessageView>;
  stopped: ReadonlySet<string>;
  onRow: (g: Guest, byKeyboard: boolean) => void;
  onSelect: (id: string) => void;
}) {
  return rows.map((g) => (
    <GuestRow
      key={g.id}
      g={g}
      look={look}
      open={openId === g.id}
      flash={flash.has(g.id)}
      notSaved={notSavedWord(g, drafts[g.id], saves[g.id])}
      choosing={choosing}
      selected={selected.has(g.id)}
      msg={latest.get(g.id)}
      stopped={stopped.has(g.id)}
      onRow={onRow}
      onSelect={onSelect}
    />
  ));
});
