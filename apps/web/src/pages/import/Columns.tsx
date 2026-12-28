import { useState } from "react";
import { detailTarget, heldBy, IMPORT_FIELDS, type DetailDef, type MapTarget, type Mapping } from "@protocol/domain";
import { t } from "../../strings.ts";
import { detailLabel } from "../../details.tsx";
import { listSep } from "../../lib/i18n.ts";
import { Notice } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";
import { samplesOf } from "./sheet.ts";
import type { useImportRows } from "./useImportRows.ts";
import type { useNaming } from "./useNaming.ts";

const NAME_NEW = "name:new";
const ASKED_AT_ONCE = 4;
const SAMPLES = 3;

export function Columns({
  rows,
  mapping,
  naming,
  nameNote,
  disabled,
  onChoose,
  onName,
}: {
  rows: ReturnType<typeof useImportRows>;
  mapping: Mapping;
  naming: ReturnType<typeof useNaming>;
  nameNote: string | null;
  disabled: boolean;
  onChoose: (header: string, target: MapTarget) => void;
  onName: (header: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { headers } = rows.laid!;
  const matched = headers.filter((h) => rows.laid!.mapping[h] !== "ignore");
  const noName = !Object.values(mapping).includes("name");
  const shown = all || noName ? headers : rows.asked.slice(0, ASKED_AT_ONCE);
  const labels = new Map<string, string>([
    ...IMPORT_FIELDS.map((f) => [f, t.field[f]!] as const),
    ...rows.choices.map((d) => [detailTarget(d.id), detailLabel(d)] as const),
  ]);

  return (
    <section className="import-columns" aria-label={t.mappingTitle}>
      <div className="import-matched">
        <Icon name="check" size={18} />
        <p>
          <b>{t.columnsMatched(matched.length)}</b> <small>{matched.map((h) => labels.get(mapping[h]!) ?? h).join(listSep)}</small>
        </p>
        <button type="button" className="link" aria-expanded={shown === headers} disabled={noName} onClick={() => setAll(!all)}>
          {all ? t.columnsLess : t.columnsAll(headers.length)}
        </button>
      </div>
      {noName ? (
        <p className="import-ask-lead">{t.columnsNoName}</p>
      ) : (
        !all && rows.asked.length > 0 && <p className="import-ask-lead">{t.columnsAsk(rows.asked.length)}</p>
      )}
      {shown.length > 0 && (
        <ul className="import-mapping">
          {shown.map((h) => (
            <li key={h}>
              <span className="import-header">
                <b>{h}</b>
                <small>{[...new Set(samplesOf(rows.laid!, h))].slice(0, SAMPLES).join(listSep)}</small>
              </span>
              <ColumnField
                header={h}
                mapping={mapping}
                choices={rows.choices}
                naming={naming}
                disabled={disabled}
                onChoose={(target) => (target === NAME_NEW ? onName(h) : onChoose(h, target as MapTarget))}
              />
            </li>
          ))}
        </ul>
      )}
      {naming.why && (
        <div id="name-new-why" className={naming.why.shown ? "notice info" : "sr-only"}>
          {naming.why.text}{" "}
          {naming.why.retry && (
            <button type="button" className="link" onClick={naming.reload}>
              {t.retry}
            </button>
          )}
        </div>
      )}
      {nameNote && <Notice tone="info">{nameNote}</Notice>}
      {naming.inUse.length > 0 && <Notice tone="info">{t.namedPending(naming.inUse.map(detailLabel))}</Notice>}
      {rows.missingRequired.map((d) => (
        <Notice key={d.id} tone="warn">
          {t.importRequiredUnmapped(detailLabel(d))}
        </Notice>
      ))}
    </section>
  );
}

function ColumnField({
  header,
  mapping,
  choices,
  naming,
  disabled,
  onChoose,
}: {
  header: string;
  mapping: Mapping;
  choices: DetailDef[];
  naming: ReturnType<typeof useNaming>;
  disabled: boolean;
  onChoose: (value: string) => void;
}) {
  const option = (target: MapTarget, label: string) => {
    const other = heldBy(mapping, target, header);
    return (
      <option key={target} value={target} disabled={other !== undefined}>
        {other === undefined ? label : `${label} ${t.takenBy(other)}`}
      </option>
    );
  };
  return (
    <select
      className="input"
      aria-label={header}
      value={mapping[header] ?? "ignore"}
      disabled={disabled}
      aria-describedby={naming.why ? "name-new-why" : undefined}
      onChange={(e) => onChoose(e.target.value)}
    >
      <option value="ignore">{t.ignore}</option>
      {IMPORT_FIELDS.map((f) => option(f, t.field[f]!))}
      <optgroup label={t.importDetailsGroup}>
        {choices.map((d) => option(detailTarget(d.id), detailLabel(d)))}
        <option value={NAME_NEW} disabled={naming.off}>
          {naming.option}
        </option>
      </optgroup>
    </select>
  );
}
