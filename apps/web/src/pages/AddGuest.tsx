import { useMemo, useState } from "react";
import {
  cleanPatch,
  editableFields,
  findDuplicates,
  HONORIFIC_CHOICES,
  isValidPhone,
  normalizePhone,
  RANK_CLASSES,
  type DetailDef,
  type DetailValue,
  type Role,
  type Status,
} from "@protocol/domain";
import { t } from "../strings.ts";
import { DetailField, detailLabel } from "../details.tsx";
import { Notice, PageHead } from "../kit.tsx";
import { ApiError } from "../lib/api.ts";
import { useEvent, useGuests } from "../lib/data.ts";
import { statusChoices, statusLabel } from "../lib/words.ts";
import { navigate, useTitle } from "../lib/router.ts";
import { ClosedNotice, PageLoading, StatusTag, useToast } from "../ui.tsx";
import { SeatStepper, StarPick } from "./guests/fields.tsx";
import { listSep, typeName } from "../lib/i18n.ts";

export function AddGuest({ eventId, role, closed }: { eventId: string; role: Role; closed: boolean }) {
  useTitle(t.addTitle);
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  const toast = useToast();
  const full = editableFields(role).includes("stars");

  const blank = {
    honorific: "",
    name: "",
    position: "",
    entity: "",
    phone: "",
    typeId: "",
    sessionId: "",
    status: "not_called" as Status,
    seats: 1,
    stars: 0,
    notes: "",
  };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [allowDup, setAllowDup] = useState(false);
  const [dv, setDv] = useState<Record<string, DetailValue | null>>({});
  const details: DetailDef[] = ev.data?.details ?? [];
  const detailError = (code: string): string | null => {
    const [kind, key] = code.split(":");
    const d = details.find((x) => x.key === key);
    if (!d) return null;
    return kind === "detail_required"
      ? t.detailRequired(detailLabel(d))
      : kind === "detail_invalid"
        ? t.detailInvalid(detailLabel(d))
        : null;
  };
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    if (k === "name" || k === "phone") setAllowDup(false);
  };

  const dupes = useMemo(
    () => (f.name.trim().length > 2 || f.phone.trim().length > 6 ? findDuplicates({ name: f.name, phone: f.phone }, sync.guests) : []),
    [f.name, f.phone, sync.guests],
  );
  const phoneBad = f.phone.trim() !== "" && !isValidPhone(normalizePhone(f.phone));

  async function submit(another: boolean) {
    if (closed || busy) return;
    setErr(null);
    if (!f.name.trim()) return setErr(t.nameRequired);
    if (phoneBad) return setErr(t.phoneInvalid);
    const values = Object.fromEntries(Object.entries(dv).filter(([, v]) => v !== null && v !== undefined));
    const check = cleanPatch({ name: f.name, details: values }, { requireName: true, details });
    if (!check.ok) return setErr(detailError(check.error) ?? t.errorGeneric);
    setBusy(true);
    try {
      const g = await sync.add({
        honorific: f.honorific || null,
        name: f.name,
        position: f.position || null,
        entity: f.entity || null,
        phone: f.phone || null,
        typeId: f.typeId || null,
        sessionId: f.sessionId || null,
        status: f.status,
        seats: f.seats,
        ...(full ? { stars: f.stars } : {}),
        notes: f.notes || null,
        ...(check.patch.details ? { details: check.patch.details } : {}),
      });
      toast.show({ text: t.added(g.name) });
      if (another) {
        setF({ ...blank, typeId: f.typeId, sessionId: f.sessionId });
        setDv({});
      } else navigate(`/e/${eventId}`);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setErr(code === "event_closed" ? t.closedAttempt : code === "phone_invalid" ? t.phoneInvalid : detailError(code) || t.errorGeneric);
    } finally {
      setBusy(false);
    }
  }

  if (ev.isLoading) return <PageLoading />;
  const types = ev.data?.types ?? [];
  const sessions = ev.data?.sessions ?? [];
  const blocked = dupes.length > 0 && !allowDup;
  const typed = JSON.stringify(f) !== JSON.stringify(blank) || Object.values(dv).some((v) => v !== null && v !== undefined);

  return (
    <main className="page">
      <PageHead title={t.addTitle} />
      {closed && <ClosedNotice eventId={eventId} text={t.addClosed} unsaved={typed} />}
      <form
        className="card addform"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <fieldset className="bare" disabled={closed}>
          <div className="grid2 whoform">
            <label className="field">
              <span>{t.fullName}</span>
              <input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} required autoFocus autoComplete="off" />
            </label>
            <label className="field">
              <span>{t.honorific}</span>
              <select className="input" value={f.honorific} onChange={(e) => set("honorific", e.target.value)}>
                <option value="">{t.honorificNone}</option>
                {RANK_CLASSES.filter((r) => r !== "none" && HONORIFIC_CHOICES.some((h) => h.rank === r)).map((r) => (
                  <optgroup key={r} label={t.rank[r]}>
                    {HONORIFIC_CHOICES.filter((h) => h.rank === r).map((h) => (
                      <option key={h.label} value={h.label}>
                        {h.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          </div>
          {dupes.length > 0 && (
            <Notice tone="warn">
              {t.dupWarn(dupes.length)}
              <ul style={{ margin: "6px 0", paddingInlineStart: 18 }}>
                {dupes.slice(0, 4).map((d) => (
                  <li key={d.id}>
                    {d.honorific} {d.name}
                    {d.position ? `${listSep}${d.position}` : ""} <StatusTag status={d.status} />
                  </li>
                ))}
              </ul>
              {!allowDup && (
                <button type="button" className="btn small" onClick={() => setAllowDup(true)}>
                  {t.dupAddAnyway}
                </button>
              )}
            </Notice>
          )}
          <div className="grid2">
            <label className="field">
              <span>{t.position}</span>
              <input className="input" value={f.position} onChange={(e) => set("position", e.target.value)} />
            </label>
            <label className="field">
              <span>{t.entity}</span>
              <input className="input" value={f.entity} onChange={(e) => set("entity", e.target.value)} />
            </label>
          </div>
          <div className="grid2">
            <label className="field">
              <span>{t.phone}</span>
              <input
                className="input"
                type="tel"
                dir="ltr"
                inputMode="tel"
                value={f.phone}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="05XXXXXXXX"
              />
              {phoneBad && <small style={{ color: "var(--color-danger-text)" }}>{t.phoneInvalid}</small>}
            </label>
            <label className="field">
              <span>{t.type}</span>
              <select className="input" value={f.typeId} onChange={(e) => set("typeId", e.target.value)}>
                <option value="">{t.noType}</option>
                {types.map((x) => (
                  <option key={x.id} value={x.id}>
                    {typeName(x)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid2">
            <label className="field">
              <span>{t.session}</span>
              <select className="input" value={f.sessionId} onChange={(e) => set("sessionId", e.target.value)}>
                <option value="">{t.noSession}</option>
                {sessions.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t.statusTitle}</span>
              <select className="input" value={f.status} onChange={(e) => set("status", e.target.value as Status)}>
                {(["not_called", "no_answer", "confirmed", "declined", "tentative"] as Status[])
                  .filter((s) => statusChoices(f.status).includes(s))
                  .map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <SeatStepper typed value={f.seats} onChange={(seats) => set("seats", seats)} />
          {full && <StarPick value={f.stars} onChange={(stars) => set("stars", stars)} />}
          {details.length > 0 && (
            <fieldset className="detailset">
              <legend>{t.guestDetails}</legend>
              <div className="detailgrid">
                {details.map((d) => (
                  <DetailField key={d.id} def={d} value={dv[d.id]} onChange={(v) => setDv((x) => ({ ...x, [d.id]: v }))} />
                ))}
              </div>
            </fieldset>
          )}
          <label className="field">
            <span>{t.notes}</span>
            <textarea className="input" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </label>
          {err && !closed && <Notice tone="err">{err}</Notice>}
          <div className="row-actions">
            <button className="btn primary" disabled={busy || blocked}>
              {t.addGuest}
            </button>
            <button type="button" className="btn" disabled={busy || blocked} onClick={() => void submit(true)}>
              {t.addAnother}
            </button>
          </div>
        </fieldset>
      </form>
      {toast.node}
    </main>
  );
}
