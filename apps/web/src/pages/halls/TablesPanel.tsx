import { useEffect, useState } from "react";
import { MAX_TABLES_PER_HALL } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { TableWords } from "../../strings-seating-common.ts";
import { api, type ApiError } from "../../lib/api.ts";
import { typeName } from "../../lib/i18n.ts";
import { namedByNumber, zoneTitle, type HallWithZones, type Zone } from "../../lib/seating.ts";
import { ConfirmSheet, Notice, useAction } from "../../kit.tsx";
import { Icon, Sheet } from "../../ui.tsx";
import { CatDot } from "../seating/bits.tsx";
import { ZoneGroups } from "../seating/groups.tsx";
import { DeleteSheet } from "./DeleteSheet.tsx";
import { CategoryField, DeleteLink, KeptNote, NumberField, SwitchField, TextField, useKeptDraft } from "./fields.tsx";
import { TableRange } from "./TableRange.tsx";
import { codeOf, deletePlace, errText, useVenue, wordsOf } from "./venue.ts";

export function TablesPanel({ hall }: { hall: HallWithZones }) {
  const { types, writable, done } = useVenue();
  const w = wordsOf(hall)!;
  const [openId, setOpenId] = useState<string | null>(null);
  if (!writable && openId) setOpenId(null);
  const open = hall.zones.find((z) => z.id === openId);
  useEffect(() => {
    if (!openId || open) return;
    setOpenId(null);
    done(t.tableGone(w));
  }, [openId, open, done, w]);
  return (
    <section className="sx-tables" aria-label={t.tablesTitle(w)}>
      <h3 className="section-title">
        {t.tablesTitle(w)} <small>{t.tablesN(hall.zones.length, w)}</small>
      </h3>
      <div className="sx-tgrid">
        <ZoneGroups zones={hall.zones}>
          {(z) => {
            const type = types.find((x) => x.id === z.typeId);
            const title = zoneTitle(z, hall);
            return (
              <button
                type="button"
                className="sx-ttile"
                data-table={z.tableNo ?? undefined}
                aria-label={t.tableTile(title, t.seatCount(z.seats), type ? typeName(type) : t.zoneAnyType)}
                onClick={() => setOpenId(z.id)}
              >
                {!namedByNumber(z, hall) && (
                  <i className="sx-tno" dir="ltr">
                    {z.tableNo}
                  </i>
                )}
                <b>{title}</b>
                <small>{t.seatCount(z.seats)}</small>
                {type && (
                  <small className="sx-tcat">
                    <CatDot color={type.color} />
                    {typeName(type)}
                  </small>
                )}
              </button>
            );
          }}
        </ZoneGroups>
      </div>
      <TableRange hall={hall} w={w} />
      {writable && <AddTables hall={hall} w={w} />}
      {open && <TableSheet key={open.id} zone={open} hall={hall} w={w} onClose={() => setOpenId(null)} />}
    </section>
  );
}

const draftOf = (z: Zone) => ({
  name: z.name,
  nameEn: z.nameEn ?? "",
  seats: String(z.seats),
  typeId: z.typeId ?? "",
  label: z.label ?? "",
  numbered: z.numbering !== null,
});

function TableSheet({ zone, hall, w, onClose }: { zone: Zone; hall: HallWithZones; w: TableWords; onClose: () => void }) {
  const { eventId, writable, ask, done, fail, refresh } = useVenue();
  const draft = useKeptDraft(zone, draftOf);
  const { d, base, busy, set, setNote } = draft;
  const [inUse, setInUse] = useState<number | null>(null);
  const [sure, setSure] = useState(false);
  const deleteAct = useAction();
  const title = zoneTitle(base, hall);
  const says = { kept: t.tableStaleKept(w), current: t.tableStale(w) };
  const finish = (text: string) => {
    onClose();
    done(text);
  };
  const save = (confirm: boolean): Promise<void> =>
    draft.send(
      () =>
        api(`/api/events/${eventId}/zones/${zone.id}`, {
          method: "PATCH",
          body: {
            version: base.version,
            name: d.name,
            nameEn: d.nameEn || null,
            seats: Number(d.seats),
            typeId: d.typeId || null,
            label: d.label,
            numbered: d.numbered,
            confirm,
          },
        }),
      () => finish(t.saved),
      says,
      {
        seats_below_held: (e: ApiError) =>
          ask({ text: t.seatsBelowAsk(d.name, Number(d.seats), Number(e.body.held), w), run: () => save(true) }),
        name_taken: (e) => setNote(errText(e)),
      },
    );
  const remove = () =>
    draft.send(
      () => deletePlace(eventId, { kind: "zone", zone: base }),
      () => finish(t.tableDeleted(w)),
      says,
      { zone_in_use: (e) => setInUse(Number(e.body.guests) || 0) },
    );
  return (
    <>
      <Sheet title={title} onClose={onClose}>
        <form
          className="sx-tableform"
          data-table={base.tableNo ?? undefined}
          onSubmit={(e) => {
            e.preventDefault();
            if (writable) void save(false);
          }}
        >
          <KeptNote text={draft.note} />
          <div className="grid2">
            <TextField label={t.tableName} required value={d.name} disabled={!writable} onChange={(name) => set({ name })} />
            <NumberField label={t.hallSeats} value={d.seats} disabled={!writable} onChange={(seats) => set({ seats })} />
          </div>
          <div className="grid2">
            <TextField label={t.nameEnLabel} latin value={d.nameEn} disabled={!writable} onChange={(nameEn) => set({ nameEn })} />
            <CategoryField value={d.typeId} disabled={!writable} onChange={(typeId) => set({ typeId })} />
          </div>
          <TextField
            label={t.tablesLabel}
            hint={t.tablesLabelHint(w)}
            value={d.label}
            disabled={!writable}
            onChange={(label) => set({ label })}
          />
          <SwitchField
            label={t.tablesNumbered(w)}
            hint={t.tablesNumberedHint(Number(d.seats) || 0)}
            value={d.numbered}
            disabled={!writable}
            onChange={(numbered) => set({ numbered })}
          />
          {writable && (
            <div className="row-actions">
              <button className="btn primary" disabled={busy || !d.name.trim()}>
                {t.save}
              </button>
              <button type="button" className="btn" onClick={onClose}>
                {t.cancel}
              </button>
              <DeleteLink label={t.tableDelete(w)} disabled={busy} onClick={() => setSure(true)} />
            </div>
          )}
        </form>
      </Sheet>
      {sure && writable && (
        <ConfirmSheet
          title={t.deleteAskTitle(title)}
          text={t.placeDeleteAsk(title, base.seats)}
          confirm={t.tableDelete(w)}
          danger
          act={deleteAct}
          onConfirm={() => remove().then(() => setSure(false))}
          onClose={() => setSure(false)}
        />
      )}
      {inUse !== null && (
        <DeleteSheet
          what={{ kind: "zone", zone: base, guests: inUse }}
          send={(p, more) => deletePlace(eventId, p, more)}
          onClose={() => setInUse(null)}
          onDone={finish}
          onError={(e) => {
            setInUse(null);
            if (draft.meets(e, says)) return;
            if (codeOf(e) === "not_found") return refresh();
            if (codeOf(e) === "source_gone") onClose();
            fail(e, w);
          }}
        />
      )}
    </>
  );
}

function AddTables({ hall, w }: { hall: HallWithZones; w: TableWords }) {
  const { eventId, done, fail } = useVenue();
  const [f, setF] = useState<{ count: string; seats: string } | null>(null);
  const act = useAction();
  if (!f)
    return (
      <button className="btn small outline" onClick={() => setF({ count: "1", seats: String(hall.zones.at(-1)?.seats ?? 10) })}>
        <Icon name="plus" />
        {t.tablesAdd(w)}
      </button>
    );
  const room = MAX_TABLES_PER_HALL - hall.zones.length;
  const n = Number(f.count) || 0;
  const countBad = n < 1 || n > room;
  const add = () =>
    api<{ zones: Zone[] }>(`/api/events/${eventId}/halls/${hall.id}/tables`, {
      method: "POST",
      body: { count: n, seats: Number(f.seats) },
    }).then(
      (r) => {
        setF(null);
        done(t.tablesAdded(r.zones.length, w));
      },
      (e: unknown) => fail(e, w),
    );
  return (
    <form
      className="sx-zonerow new"
      onSubmit={(e) => {
        e.preventDefault();
        void act.run(add);
      }}
    >
      <div className="grid2 pair">
        <NumberField label={t.tablesCount(w)} max={3} value={f.count} onChange={(count) => setF({ ...f, count })} />
        <NumberField label={t.tablesSeats(w)} max={4} value={f.seats} onChange={(seats) => setF({ ...f, seats })} />
      </div>
      {countBad && <Notice tone="err">{room > 0 ? t.tablesCountRange(room) : t.tablesErr(w).too_many_tables}</Notice>}
      <div className="row-actions">
        <button className="btn primary small" disabled={act.busy || countBad}>
          {t.tablesAdd(w)}
        </button>
        <button type="button" className="btn small" onClick={() => setF(null)}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
