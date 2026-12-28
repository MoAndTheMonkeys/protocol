import { useEffect, useState } from "react";
import { fitsKind, type DetailDef, type DetailValue } from "@protocol/domain";
import { t } from "./strings.ts";
import { fmtEventDate } from "./lib/format.ts";
import { pick } from "./lib/i18n.ts";

export function fmtDetail(def: DetailDef, v: DetailValue | null | undefined, opts: { long?: boolean } = {}): string {
  if (v === null || v === undefined || v === "") return "";
  if (!fitsKind(def, v)) return String(v);
  if (def.kind === "yesno") return v ? t.yes : t.no;
  if (def.kind === "date") return opts.long ? fmtEventDate(String(v)) : String(v);
  return String(v);
}

export const detailLabel = (def: Pick<DetailDef, "labelAr" | "labelEn">) => pick(def.labelAr || def.labelEn || "", def.labelEn);

export function DetailField({
  def,
  value,
  onChange,
  disabled,
  compact,
}: {
  def: DetailDef;
  value: DetailValue | null | undefined;
  onChange: (v: DetailValue | null) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const label = (
    <span>
      {detailLabel(def)}
      {def.required && <small className="req"> {t.requiredMark}</small>}
    </span>
  );
  const odd = value !== null && value !== undefined && !fitsKind(def, value);
  const note = odd ? (
    <small className="warnline">
      {t.detailNotFit}: {String(value)}
    </small>
  ) : null;
  if (def.kind === "choice") {
    return (
      <label className="field">
        {label}
        <select
          className="input"
          value={typeof value === "string" && def.choices.includes(value) ? value : ""}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value || null)}
          required={def.required && !compact}
        >
          <option value="">{t.noValue}</option>
          {def.choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {note}
      </label>
    );
  }
  if (def.kind === "yesno") {
    const cur = typeof value === "boolean" ? value : null;
    return (
      <div className="field">
        {label}
        <div className="seg" role="group" aria-label={detailLabel(def)}>
          <button type="button" disabled={disabled} aria-pressed={cur === true} onClick={() => onChange(cur === true ? null : true)}>
            {t.yes}
          </button>
          <button type="button" disabled={disabled} aria-pressed={cur === false} onClick={() => onChange(cur === false ? null : false)}>
            {t.no}
          </button>
        </div>
        {note}
      </div>
    );
  }
  const type = def.kind === "date" ? "date" : "text";
  const shown = value === null || value === undefined ? "" : String(value);
  return (
    <label className="field">
      {label}
      <TextishInput
        type={type}
        numeric={def.kind === "number"}
        value={shown}
        disabled={disabled}
        required={def.required && !compact}
        onCommit={(raw) => {
          const s = raw.trim();
          if (!s) return onChange(null);
          if (def.kind === "number") {
            const n = Number(s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,٬\s]/g, ""));
            return onChange(Number.isFinite(n) ? n : s);
          }
          onChange(s);
        }}
      />
      {note}
    </label>
  );
}

function TextishInput({
  type,
  numeric,
  value,
  disabled,
  required,
  onCommit,
}: {
  type: string;
  numeric: boolean;
  value: string;
  disabled?: boolean;
  required?: boolean;
  onCommit: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className="input"
      type={type}
      inputMode={numeric ? "decimal" : undefined}
      dir={numeric || type === "date" ? "ltr" : undefined}
      value={v}
      disabled={disabled}
      required={required}
      onChange={(e) => {
        setV(e.target.value);
        if (type === "date") onCommit(e.target.value);
      }}
      onBlur={() => {
        if (type !== "date" && v !== value) onCommit(v);
      }}
    />
  );
}
