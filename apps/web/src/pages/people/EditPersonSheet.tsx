import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { cleanPersonPatch, HONORIFIC_CHOICES, isValidPhone, normalizePhone, RANK_CLASSES, type Person } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { Notice, useAction } from "../../kit.tsx";
import { Sheet } from "../../ui.tsx";

const fieldsOf = (p: Person) => ({
  honorific: p.honorific ?? "",
  name: p.name,
  position: p.position ?? "",
  entity: p.entity ?? "",
  phone: p.phone ?? "",
  phone2: p.phone2 ?? "",
  email: p.email ?? "",
  stars: p.stars,
  notes: p.notes ?? "",
});
type Fields = ReturnType<typeof fieldsOf>;
type TextField = Exclude<keyof Fields, "stars">;

const phoneBad = (v: string) => v.trim() !== "" && !isValidPhone(normalizePhone(v));

function refusal(e: unknown) {
  const code = e instanceof ApiError ? e.code : (e as Error).message;
  if (e instanceof ApiError && e.status === 409 && e.body.current) return t.editStale;
  return code === "phone_invalid" ? t.phoneInvalid : code === "name_required" ? t.nameRequired : t.errorGeneric;
}

export function EditPersonSheet({
  person,
  open,
  kept,
  onClose,
  onSaved,
  onStale,
}: {
  person: Person;
  open: number;
  kept: number;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onStale: () => void;
}) {
  const [f, setF] = useState(() => fieldsOf(person));
  const [base, setBase] = useState(person);
  const act = useAction(refusal);
  const set = (part: Partial<Fields>) => setF((x) => ({ ...x, ...part }));

  async function save() {
    const was = fieldsOf(base);
    const changed = (Object.keys(f) as (keyof Fields)[]).filter((k) => f[k] !== was[k]);
    if (!changed.length) return onClose();
    const changes = Object.fromEntries(changed.map((k) => [k, f[k] === "" ? null : f[k]]));
    const check = cleanPersonPatch(changes);
    if (!check.ok) throw new Error(check.error);
    try {
      const r = await api<{ applied: number }>(`/api/people/${person.id}`, { method: "PATCH", body: { version: base.version, changes } });
      onSaved(t.editSaved(r.applied));
    } catch (e) {
      const theirs = e instanceof ApiError && e.status === 409 ? (e.body.current as Person | undefined) : undefined;
      if (theirs) {
        setBase(theirs);
        setF(fieldsOf(theirs));
        onStale();
      }
      throw e;
    }
  }

  const field = (key: TextField, label: string, more: InputHTMLAttributes<HTMLInputElement> = {}, below?: ReactNode) => (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...more} />
      {below}
    </label>
  );
  const phone = (key: "phone" | "phone2", label: string) =>
    field(
      key,
      label,
      { type: "tel", dir: "ltr", inputMode: "tel", placeholder: "05XXXXXXXX" },
      phoneBad(f[key]) && <small className="field-err">{t.phoneInvalid}</small>,
    );
  return (
    <Sheet title={t.editTitle} onClose={() => !act.busy && onClose()}>
      <p className="sub">{t.editNote(open, kept)}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act.run(save);
        }}
      >
        <label className="field">
          <span>{t.honorific}</span>
          <select className="input" value={f.honorific} onChange={(e) => set({ honorific: e.target.value })}>
            <option value="">{t.honorificNone}</option>
            {f.honorific && !HONORIFIC_CHOICES.some((h) => h.label === f.honorific) && <option value={f.honorific}>{f.honorific}</option>}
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
        {field("name", t.fullName, { required: true, autoComplete: "off" })}
        <div className="grid2">
          {field("position", t.position)}
          {field("entity", t.entity)}
        </div>
        <div className="grid2">
          {phone("phone", t.phone)}
          {phone("phone2", t.phone2)}
        </div>
        {field("email", t.email, { type: "email", dir: "ltr" })}
        <div className="field">
          <span>{t.stars}</span>
          <div className="starpick" role="group" aria-label={t.stars}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={t.starN(n)}
                aria-pressed={f.stars >= n}
                onClick={() => set({ stars: f.stars === n ? 0 : n })}
              >
                ★
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>{t.personNotes}</span>
          <textarea className="input" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
          <small>{t.personNotesHint}</small>
        </label>
        {act.error && <Notice tone="err">{act.error}</Notice>}
        <div className="sheet-foot">
          <button type="button" className="btn" disabled={act.busy} onClick={onClose}>
            {t.cancel}
          </button>
          <button className="btn primary" disabled={act.busy || phoneBad(f.phone) || phoneBad(f.phone2)}>
            {act.busy ? <span className="spinner" /> : t.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
