import { useEffect, useState } from "react";
import { t } from "../../strings.ts";
import type { TableWords } from "../../strings-seating-common.ts";
import { api, ApiError } from "../../lib/api.ts";
import { listSep } from "../../lib/i18n.ts";
import { zoneTitle, type HallWithZones, type Zone } from "../../lib/seating.ts";
import { Field, NumberField, TextField, typeOptions } from "./fields.tsx";
import { codeOf, isBelowHeld, useVenue } from "./venue.ts";

const KEEP = "keep";
const NO_CHANGES = { label: "", clearLabel: false, typeId: KEEP, seats: "" };

const newest = (known: readonly Zone[], read: readonly Zone[]) =>
  read.map((z) => {
    const k = known.find((x) => x.id === z.id);
    return k && k.version > z.version ? k : z;
  });

export function TableRange({ hall, w }: { hall: HallWithZones; w: TableWords }) {
  const { eventId, types, writable, ask, done, fail } = useVenue();
  const [f, setF] = useState({ from: null as string | null, to: null as string | null, ...NO_CHANGES });
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const changes = f.clearLabel || f.label.trim() !== "" || f.typeId !== KEEP || f.seats.trim() !== "";
  const [base, setBase] = useState(hall.zones);
  useEffect(() => {
    if (!changes) setBase((b) => newest(b, hall.zones));
  }, [hall.zones, changes]);
  const nos = base.map((z) => z.tableNo ?? 0);
  const lowest = nos.length ? Math.min(...nos) : 1;
  const fromText = f.from ?? String(lowest);
  const toText = f.to ?? String(Math.min(lowest + 4, Math.max(lowest, ...nos)));
  const from = Number(fromText);
  const to = Number(toText);
  const inRange = (z: Zone) => (z.tableNo ?? 0) >= from && (z.tableNo ?? 0) <= to;
  const inRun = hall.zones.filter(inRange);
  const nameOf = (no: number) => {
    const z = hall.zones.find((x) => x.tableNo === no);
    return z ? zoneTitle(z, hall) : String(no);
  };
  const body = {
    from,
    to,
    ...(f.clearLabel ? { label: null } : f.label.trim() ? { label: f.label } : {}),
    ...(f.typeId !== KEEP ? { typeId: f.typeId || null } : {}),
    ...(f.seats.trim() ? { seats: Number(f.seats) } : {}),
  };
  const send = async (confirm: boolean) => {
    setBusy(true);
    const seen = base.filter(inRange).map((z) => ({ id: z.id, no: z.tableNo, version: z.version }));
    try {
      const r = await api<{ updated: Zone[]; stale: number[] }>(`/api/events/${eventId}/halls/${hall.id}/tables`, {
        method: "PATCH",
        body: { ...body, seen, confirm },
      });
      setBase((b) => newest(r.updated, b));
      set(NO_CHANGES);
      const applied = t.tablesApplied(r.updated.length, w);
      done(r.stale.length ? `${applied}. ${t.tablesStale(r.stale, w)}` : applied);
    } catch (err) {
      const answer = err instanceof ApiError ? err.body : {};
      const tables = (Array.isArray(answer.tables) ? answer.tables : []) as (number | { no: number; held: number })[];
      if (isBelowHeld(err)) {
        const lines = tables.map((x) => (typeof x === "number" ? nameOf(x) : t.seatsBelowHeld(nameOf(x.no), x.held)));
        ask({ text: t.seatsBelowRun(lines.join(listSep)), run: () => send(true) });
      } else if (codeOf(err) === "numbering_in_use" && tables.length)
        done(t.numberingInUseTables(tables.map((x) => nameOf(typeof x === "number" ? x : x.no)).join(listSep)));
      else if (codeOf(err) === "stale" && Array.isArray(answer.stale)) {
        const current = Array.isArray(answer.current) ? (answer.current as Zone[]) : [];
        setBase((b) => [...b.filter((z) => !inRange(z)), ...current]);
        done(t.tablesStale(answer.stale as number[], w));
      } else fail(err, w);
    } finally {
      setBusy(false);
    }
  };
  const locked = !writable || hall.zones.length === 0;
  const typed = changes || f.from !== null || f.to !== null;
  if (locked && !typed) return null;
  const removed = !hall.zones.length || (base.some(inRange) && !inRun.length);
  const reason = !writable
    ? t.hallErr.event_closed
    : removed
      ? t.tablesRangeGone(w)
      : from > to
        ? t.tablesRangeReversed
        : !inRun.length
          ? t.tablesRangeNone(w)
          : null;
  return (
    <details className="sx-more sx-trange">
      <summary>{t.tablesRange(w)}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked) void send(false);
        }}
      >
        <div className="grid2 pair">
          <NumberField label={t.tablesFrom(w)} max={4} value={fromText} disabled={locked} onChange={(v) => set({ from: v })} />
          <NumberField label={t.tablesTo(w)} max={4} value={toText} disabled={locked} onChange={(v) => set({ to: v })} />
        </div>
        <TextField
          label={t.tablesLabel}
          hint={t.tablesLabelHint(w)}
          value={f.label}
          placeholder={t.tablesKeep}
          disabled={locked || f.clearLabel}
          onChange={(label) => set({ label })}
        />
        <label className="check">
          <input type="checkbox" checked={f.clearLabel} disabled={locked} onChange={(e) => set({ clearLabel: e.target.checked })} />
          {t.tablesClearLabel}
        </label>
        <div className="grid2 pair">
          <Field label={t.zoneFor}>
            <select className="input" value={f.typeId} disabled={locked} onChange={(e) => set({ typeId: e.target.value })}>
              <option value={KEEP}>{t.tablesKeep}</option>
              <option value="">{t.tablesClear}</option>
              {typeOptions(types)}
            </select>
          </Field>
          <NumberField
            label={t.tablesSeats(w)}
            value={f.seats}
            placeholder={t.tablesKeep}
            disabled={locked}
            onChange={(seats) => set({ seats })}
          />
        </div>
        {reason && <div className="notice warn">{reason}</div>}
        <div className="row-actions">
          <button className="btn primary" disabled={busy || locked || !inRun.length || !changes}>
            {t.tablesApply(inRun.length, w)}
          </button>
        </div>
      </form>
    </details>
  );
}
