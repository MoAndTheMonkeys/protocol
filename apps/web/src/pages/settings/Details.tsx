import { useState } from "react";
import { DETAIL_CATALOGUE, DETAIL_KINDS, sameName, type DetailDef, type DetailKind, type DetailShow } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { Library } from "../../lib/data.ts";
import { pick } from "../../lib/i18n.ts";
import { detailLabel } from "../../details.tsx";
import { Notice, useAction } from "../../kit.tsx";
import { Icon, StatusTag } from "../../ui.tsx";
import { Archived, errText, RowForm, SetList, useSaves, type RowView, type Send } from "./parts.tsx";

const PATH = "/api/library/details";
const SHOW_KEYS: (keyof DetailShow)[] = ["list", "filter", "import", "report"];

const blankDetail = (): DetailDef => ({
  id: "",
  key: "",
  labelAr: "",
  labelEn: "",
  kind: "text",
  choices: [],
  required: false,
  show: { list: false, filter: false, import: true, report: false },
  sort: 0,
  archived: false,
});

export const KindTag = ({ kind }: { kind: DetailKind }) => <span className="kindtag">{t.detailKind[kind]}</span>;

export function Details({ lib, admin }: { lib: Library; admin: boolean }) {
  const { send, quick, toast } = useSaves(["library"]);
  const [adding, setAdding] = useState(false);
  const live = lib.details.filter((d) => !d.archived);
  const common = DETAIL_CATALOGUE.filter((d) => !lib.details.some((x) => x.key === d.key));
  const view = (d: DetailDef): RowView => {
    const other = pick(d.labelEn ?? "", d.labelAr);
    const places = SHOW_KEYS.filter((k) => d.show[k]).map((k) => t.showIn[k]);
    return {
      name: detailLabel(d),
      marks: (
        <>
          {" "}
          <KindTag kind={d.kind} />
          {d.required && <span className="kindtag">{t.required}</span>}
        </>
      ),
      note: [other !== detailLabel(d) && other, t.eventsUsing(lib.usage.details[d.id] ?? 0, lib.usage.events)].filter(Boolean).join(" · "),
      more: places.length > 0 && <small>{t.showsIn(places)}</small>,
    };
  };
  return (
    <>
      <SetList
        label={t.settingsPlace.details.label}
        items={live}
        view={view}
        editor={admin ? (d, close) => <DetailForm d={d} send={send} onClose={close} /> : undefined}
        empty={t.noDetails}
      />
      {admin &&
        (adding ? (
          <div className="setlist">
            <DetailForm d={blankDetail()} send={send} onClose={() => setAdding(false)} />
          </div>
        ) : (
          <button type="button" className="btn set-add" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            {t.newDetail}
          </button>
        ))}
      {admin && common.length > 0 && (
        <section className="set-more" aria-label={t.commonDetails}>
          <h2 className="section-title">{t.commonDetails}</h2>
          <p className="sub">{t.commonDetailsSub}</p>
          <div className="chips">
            {common.map((d) => (
              <button
                key={d.key}
                type="button"
                className="chip"
                onClick={() => void quick(PATH, "POST", { templateKey: d.key }, t.detailSaved(detailLabel(d)))}
              >
                <Icon name="plus" size={16} />
                {detailLabel(d)}
              </button>
            ))}
          </div>
        </section>
      )}
      <Archived
        items={lib.details.filter((d) => d.archived)}
        view={view}
        onBack={admin ? (d) => quick(`${PATH}/${d.id}`, "PATCH", { archived: false }) : undefined}
      />
      {toast}
    </>
  );
}

function sampleOf(d: DetailDef) {
  if (d.kind === "choice") return d.choices[0] ?? "";
  if (d.kind === "yesno") return t.yes;
  if (d.kind === "number") return "3";
  return d.kind === "date" ? "2026-12-10" : t.sampleValue;
}

function DetailForm({ d, send, onClose }: { d: DetailDef; send: Send; onClose: () => void }) {
  const [x, setX] = useState(d);
  const act = useAction(errText);
  const isNew = !d.id;
  const path = `${PATH}/${d.id}`;
  const save = () =>
    send(
      isNew ? PATH : path,
      isNew ? "POST" : "PATCH",
      { labelAr: x.labelAr, labelEn: x.labelEn, kind: x.kind, choices: x.choices, required: x.required, show: x.show },
      t.detailSaved(detailLabel(x)),
    );
  return (
    <RowForm
      title={isNew ? t.newDetail : t.editDetail(detailLabel(d))}
      act={act}
      ready={Boolean(x.labelAr.trim()) && (x.kind !== "choice" || x.choices.length > 0)}
      onSave={save}
      onClose={onClose}
      remove={isNew ? undefined : { label: t.archive, run: () => send(path, "PATCH", { archived: true }, t.detailArchived) }}
    >
      <div className="grid2">
        <label className="field">
          <span>{t.labelAr}</span>
          <input className="input" value={x.labelAr} placeholder={t.labelArPh} onChange={(e) => setX({ ...x, labelAr: e.target.value })} />
        </label>
        <label className="field">
          <span>{t.labelEn}</span>
          <input
            className="input"
            dir="ltr"
            value={x.labelEn ?? ""}
            placeholder="Table number"
            onChange={(e) => setX({ ...x, labelEn: e.target.value })}
          />
        </label>
      </div>
      <div className="field">
        <span>{t.detailKindTitle}</span>
        <div className="seg wrap" role="group" aria-label={t.detailKindTitle}>
          {DETAIL_KINDS.map((kind) => (
            <button key={kind} type="button" aria-pressed={x.kind === kind} onClick={() => setX({ ...x, kind })}>
              {t.detailKind[kind]}
            </button>
          ))}
        </div>
        {!isNew && x.kind !== d.kind && <Notice tone="warn">{t.kindChangeWarn}</Notice>}
      </div>
      {x.kind === "choice" && <Choices choices={x.choices} onChange={(choices) => setX({ ...x, choices })} />}
      <label className="switch">
        <span>
          {t.required}
          <small>{t.requiredHint}</small>
        </span>
        <input type="checkbox" checked={x.required} onChange={(e) => setX({ ...x, required: e.target.checked })} />
      </label>
      <div className="field">
        <span>{t.showInTitle}</span>
        <div className="showin">
          {SHOW_KEYS.map((k) => (
            <label key={k}>
              <input type="checkbox" checked={x.show[k]} onChange={(e) => setX({ ...x, show: { ...x.show, [k]: e.target.checked } })} />
              {t.showIn[k]}
            </label>
          ))}
        </div>
        <small>{t.showInHint}</small>
      </div>
      <div className="preview" aria-label={t.previewInList}>
        <small>{t.previewInList}</small>
        <b className="name">{t.statusPreviewGuest}</b>
        <span className="meta">
          <StatusTag status="confirmed" />
          <span>{t.seatsN(2)}</span>
          {x.show.list && x.labelAr && (
            <span>
              {detailLabel(x)}: <b>{sampleOf(x)}</b>
            </span>
          )}
        </span>
        {!x.show.list && <small>{t.previewNotInList}</small>}
      </div>
    </RowForm>
  );
}

function Choices({ choices, onChange }: { choices: string[]; onChange: (choices: string[]) => void }) {
  const [typed, setTyped] = useState("");
  const add = () => {
    const c = typed.trim();
    if (c && !choices.some((y) => sameName(y, c))) onChange([...choices, c]);
    setTyped("");
  };
  return (
    <div className="field">
      <span>{t.choices}</span>
      <div className="chips">
        {choices.map((c) => (
          <span key={c} className="xchip">
            {c}
            <button type="button" aria-label={t.removeX(c)} onClick={() => onChange(choices.filter((y) => y !== c))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="addrow">
        <input
          className="input"
          placeholder={t.newChoice}
          aria-label={t.newChoice}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
        />
        <button type="button" className="btn" disabled={!typed.trim()} onClick={add}>
          {t.add}
        </button>
      </div>
    </div>
  );
}
