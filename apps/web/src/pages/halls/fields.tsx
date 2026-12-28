import { useEffect, useState, type ReactNode } from "react";
import { latinDigits, type GuestType } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { ApiError } from "../../lib/api.ts";
import { rebaseDraft, sameDraft } from "../../lib/draft.ts";
import { typeName } from "../../lib/i18n.ts";
import { ConfirmSheet, useAction } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";
import { CatDot } from "../seating/bits.tsx";
import { codeOf, currentOf, useVenue, type Ask } from "./venue.ts";

type Says = { kept: string; current?: string };
type Answers = Record<string, (e: ApiError) => void>;

type Typed = { value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string };

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </label>
  );
}

export function TextField({
  label,
  hint,
  latin,
  required,
  onChange,
  ...input
}: Typed & { label: string; hint?: string; latin?: boolean; required?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      <input className="input" dir={latin ? "ltr" : undefined} required={required} onChange={(e) => onChange(e.target.value)} {...input} />
    </Field>
  );
}

export function NumberField({ label, max = 6, onChange, ...input }: Typed & { label: string; max?: number }) {
  return (
    <Field label={label}>
      <input
        className="input"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        dir="ltr"
        onChange={(e) => onChange(latinDigits(e.target.value).replace(/\D/g, "").slice(0, max))}
        {...input}
      />
    </Field>
  );
}

export const typeOptions = (types: GuestType[]) =>
  types.map((c) => (
    <option key={c.id} value={c.id}>
      {typeName(c)}
    </option>
  ));

export function CategoryField({ value, onChange, disabled }: Typed) {
  const { types } = useVenue();
  return (
    <Field label={t.zoneFor}>
      <span className="sx-catpick">
        <CatDot color={types.find((x) => x.id === value)?.color} />
        <select className="input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t.zoneAnyType}</option>
          {typeOptions(types)}
        </select>
      </span>
    </Field>
  );
}

export function SwitchField({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="switch">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function useKeptDraft<T extends { version: number }, D extends Record<string, unknown>>(live: T, draftOf: (x: T) => D) {
  const { done, fail, refresh } = useVenue();
  const [base, setBase] = useState(live);
  const [d, setD] = useState(() => draftOf(live));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = draftOf(base);
  const dirty = !sameDraft(d, start);
  useEffect(() => {
    if (live.version > base.version && !dirty) {
      setBase(live);
      setD(draftOf(live));
    }
  }, [live, base.version, dirty, draftOf]);

  const take = (saved: T) => {
    setBase(saved);
    setD((cur) => (cur === d ? draftOf(saved) : cur));
  };
  const keepTypedOver = (current: T) => {
    const kept = rebaseDraft(d, start, draftOf(current));
    setBase(current);
    setD(kept);
    return !sameDraft(kept, draftOf(current));
  };
  const meets = (e: unknown, says: Says) => {
    const current = currentOf<T>(e);
    if (!current) return false;
    setNote(keepTypedOver(current) ? says.kept : (says.current ?? null));
    refresh();
    return true;
  };
  async function send<R>(work: () => Promise<R>, onSent: (r: R) => void, says: Says, answers?: Answers) {
    setBusy(true);
    setNote(null);
    try {
      onSent(await work());
    } catch (e) {
      const own = answers?.[codeOf(e)];
      if (own) own(e as ApiError);
      else if (codeOf(e) === "not_found") refresh();
      else if (!meets(e, says)) fail(e);
    } finally {
      setBusy(false);
    }
  }
  const save = (work: () => Promise<T>, says: Says, answers?: Answers) =>
    send(
      work,
      (saved) => {
        take(saved);
        done(t.saved);
      },
      says,
      answers,
    );
  return {
    base,
    d,
    start,
    dirty,
    note,
    setNote,
    busy,
    meets,
    send,
    save,
    set: (p: Partial<D>) => setD({ ...d, ...p }),
    reset: () => setD(start),
  };
}

export function OrderButtons({ first, last, onMove }: { first: boolean; last: boolean; onMove: (d: -1 | 1) => void }) {
  return (
    <span className="sx-order">
      <button type="button" className="iconbtn" aria-label={t.moveUp} disabled={first} onClick={() => onMove(-1)}>
        <Icon name="chev" />
      </button>
      <button type="button" className="iconbtn down" aria-label={t.moveDown} disabled={last} onClick={() => onMove(1)}>
        <Icon name="chev" />
      </button>
    </span>
  );
}

export function DeleteLink({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="link danger" disabled={disabled} onClick={onClick}>
      <Icon name="trash" size={16} />
      {label}
    </button>
  );
}

export function GoneNote({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="notice warn" role="alert">
      {text}
      <div className="row-actions">
        <button type="button" className="btn small" onClick={onClose}>
          {t.close}
        </button>
      </div>
    </div>
  );
}

export const KeptNote = ({ text }: { text: string | null }) =>
  text && (
    <div className="notice warn" role="alert">
      {text}
    </div>
  );

export function AskSheet({ ask, onClose, onDone }: { ask: Ask; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  return (
    <ConfirmSheet
      title={t.seatsBelowTitle}
      text={ask.text}
      confirm={t.seatsChangeAnyway}
      danger
      act={act}
      onClose={onClose}
      onConfirm={() => ask.run().then(onDone)}
    />
  );
}
