import { useState } from "react";
import { seatLabels, type SeatNumbering } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import { typeName } from "../../lib/i18n.ts";
import { zoneTitle, type Zone } from "../../lib/seating.ts";
import { useAction } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";
import { CatDot } from "../seating/bits.tsx";
import {
  CategoryField,
  DeleteLink,
  GoneNote,
  KeptNote,
  NumberField,
  OrderButtons,
  SwitchField,
  TextField,
  useKeptDraft,
} from "./fields.tsx";
import { useVenue } from "./venue.ts";

const draftOf = (z: Zone | null) => ({
  name: z?.name ?? "",
  nameEn: z?.nameEn ?? "",
  seats: String(z?.seats ?? 20),
  typeId: z?.typeId ?? "",
  numbered: Boolean(z?.numbering),
  prefix: z?.numbering?.prefix ?? "A-B",
  from: String(z?.numbering?.from ?? 1),
  to: String(z?.numbering?.to ?? 10),
});
type ZoneDraft = ReturnType<typeof draftOf>;
const bodyOf = (d: ZoneDraft) => ({
  name: d.name,
  nameEn: d.nameEn || null,
  seats: Number(d.seats),
  typeId: d.typeId || null,
  numbering: d.numbered ? { prefix: d.prefix, from: Number(d.from), to: Number(d.to) } : null,
});
const span = (labels: string[]) => (labels.length ? `${labels[0]} … ${labels.at(-1)}` : "");

function Numbering({ d, set, disabled }: { d: ZoneDraft; set: (p: Partial<ZoneDraft>) => void; disabled: boolean }) {
  const n: SeatNumbering = { prefix: d.prefix.toUpperCase().replace(/\s+/g, ""), from: Number(d.from) || 1, to: Number(d.to) || 1 };
  const seats = Number(d.seats) || 0;
  const labels = seatLabels(n, seats);
  return (
    <>
      <div className="grid3">
        <TextField label={t.zoneRows} latin value={d.prefix} disabled={disabled} placeholder="A-C" onChange={(prefix) => set({ prefix })} />
        <NumberField label={t.zoneFrom} value={d.from} disabled={disabled} onChange={(from) => set({ from })} />
        <NumberField label={t.zoneTo} value={d.to} disabled={disabled} onChange={(to) => set({ to })} />
      </div>
      <p className="sx-note" dir="ltr">
        {labels.length > 0 && `${span(labels)} (${labels.length})`}
      </p>
      {labels.length < seats && <p className="sx-note over">{t.zoneNumbersShort(seats - labels.length)}</p>}
    </>
  );
}

function ZoneFields({ d, set, disabled }: { d: ZoneDraft; set: (p: Partial<ZoneDraft>) => void; disabled: boolean }) {
  return (
    <>
      <div className="grid2">
        <TextField label={t.zoneName} value={d.name} disabled={disabled} onChange={(name) => set({ name })} />
        <NumberField label={t.hallSeats} value={d.seats} disabled={disabled} onChange={(seats) => set({ seats })} />
      </div>
      <div className="grid2">
        <TextField label={t.nameEnLabel} latin value={d.nameEn} disabled={disabled} onChange={(nameEn) => set({ nameEn })} />
        <CategoryField value={d.typeId} disabled={disabled} onChange={(typeId) => set({ typeId })} />
      </div>
      <SwitchField
        label={t.zoneNumbered}
        hint={t.zoneNumberedHint}
        value={d.numbered}
        disabled={disabled}
        onChange={(numbered) => set({ numbered })}
      />
      {d.numbered && <Numbering d={d} set={set} disabled={disabled} />}
    </>
  );
}

export function ZoneEditor({
  zone,
  gone,
  locked,
  first,
  last,
  onMove,
  onDelete,
}: {
  zone: Zone;
  gone?: () => void;
  locked: boolean;
  first: boolean;
  last: boolean;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { eventId, types, writable, ask } = useVenue();
  const draft = useKeptDraft(zone, draftOf);
  const { d, base, dirty } = draft;
  const [opened, setOpened] = useState(false);
  const canEdit = writable && !locked;
  const open = opened || dirty || Boolean(gone);
  const type = types.find((x) => x.id === base.typeId);
  const seatNames = base.numbering ? span(seatLabels(base.numbering, base.seats)) : "";
  const save = (confirm: boolean): Promise<void> =>
    draft.save(
      () =>
        api<{ zone: Zone }>(`/api/events/${eventId}/zones/${zone.id}`, {
          method: "PATCH",
          body: { version: base.version, ...bodyOf(d), confirm },
        }).then((r) => r.zone),
      { kept: t.zoneStaleKept },
      {
        seats_below_held: (e) => ask({ text: t.seatsBelowAsk(d.name, Number(d.seats), Number(e.body.held), null), run: () => save(true) }),
      },
    );
  return (
    <form
      className="sx-zonerow"
      data-zone={zone.id}
      onSubmit={(e) => {
        e.preventDefault();
        if (canEdit) void save(false);
      }}
    >
      <button type="button" className="sx-zonehead" aria-expanded={open} onClick={() => setOpened(!open)}>
        <CatDot color={type?.color} />
        <span>
          <b>{zoneTitle(base, null)}</b>
          <small>
            {[t.seatCount(base.seats), type && typeName(type)].filter(Boolean).join(" · ")}
            {seatNames && <bdi dir="ltr">{seatNames}</bdi>}
          </small>
        </span>
        <Icon name="chev" />
      </button>
      {gone && <GoneNote text={t.zoneGone} onClose={gone} />}
      {open && (
        <>
          <ZoneFields d={d} set={draft.set} disabled={!canEdit} />
          <KeptNote text={draft.note} />
          {canEdit && (
            <div className="row-actions">
              {dirty && (
                <>
                  <button className="btn primary small" disabled={draft.busy}>
                    {t.save}
                  </button>
                  <button type="button" className="btn small" onClick={draft.reset}>
                    {t.cancel}
                  </button>
                </>
              )}
              <DeleteLink label={t.zoneDelete} onClick={onDelete} />
              {!(first && last) && <OrderButtons first={first} last={last} onMove={onMove} />}
            </div>
          )}
        </>
      )}
    </form>
  );
}

export function NewZone({ hallId }: { hallId: string }) {
  const { eventId, done, fail } = useVenue();
  const [d, setD] = useState<ZoneDraft | null>(null);
  const act = useAction();
  if (!d)
    return (
      <button className="btn small outline" onClick={() => setD(draftOf(null))}>
        <Icon name="plus" />
        {t.zoneAdd}
      </button>
    );
  return (
    <form
      className="sx-zonerow new"
      onSubmit={(e) => {
        e.preventDefault();
        void act.run(() =>
          api(`/api/events/${eventId}/halls/${hallId}/zones`, { method: "POST", body: bodyOf(d) }).then(() => {
            setD(null);
            done(t.zoneAdded);
          }, fail),
        );
      }}
    >
      <ZoneFields d={d} set={(p) => setD({ ...d, ...p })} disabled={false} />
      <div className="row-actions">
        <button className="btn primary small" disabled={act.busy || !d.name.trim()}>
          {t.zoneAdd}
        </button>
        <button type="button" className="btn small" onClick={() => setD(null)}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
