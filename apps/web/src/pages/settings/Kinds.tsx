import { useState } from "react";
import type { DetailDef, EventKindData, EventSummary } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { Library } from "../../lib/data.ts";
import { evName, listSep, pick, typeName } from "../../lib/i18n.ts";
import { typedText } from "../../lib/seating.ts";
import { detailLabel } from "../../details.tsx";
import { useAction } from "../../kit.tsx";
import { KindTag } from "./Details.tsx";
import { AddRow, Archived, errText, RowForm, SetList, useSaves, type RowView, type Send } from "./parts.tsx";

const PATH = "/api/library/kinds";
const lines = (s: string) =>
  s
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);

const view = (k: EventKindData): RowView => ({
  name: pick(k.nameAr, k.nameEn),
  note: [
    k.sessions.map(typedText).join(listSep),
    t.summaryCategories(
      k.categories.length,
      k.categories.slice(0, 2).map((name) => typedText(typeName({ name }))),
    ),
  ]
    .filter(Boolean)
    .join(" · "),
});

export function Kinds({ lib, admin, events }: { lib: Library; admin: boolean; events: EventSummary[] }) {
  const { send, quick, toast } = useSaves(["library"]);
  const [picked, setPicked] = useState("");
  const from = events.find((e) => e.id === picked) ?? events[0];
  const details = lib.details.filter((d) => !d.archived);
  return (
    <>
      <SetList
        label={t.settingsPlace.kinds.label}
        items={lib.kinds.filter((k) => !k.archived)}
        view={view}
        editor={admin ? (k, close) => <KindForm k={k} details={details} send={send} onClose={close} /> : undefined}
        empty={t.noKinds}
      />
      {admin && (
        <AddRow label={t.newKind} placeholder={t.newKindPh} onAdd={(nameAr) => send(PATH, "POST", { nameAr }, t.kindSaved(nameAr))} />
      )}
      {admin && from && (
        <section className="set-more" aria-label={t.saveAsKind}>
          <h2 className="section-title">{t.saveAsKind}</h2>
          <p className="sub">{t.saveAsKindSub(evName(from))}</p>
          {events.length > 1 && (
            <select className="input" value={from.id} aria-label={t.pickEvent} onChange={(e) => setPicked(e.target.value)}>
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {evName(e)}
                </option>
              ))}
            </select>
          )}
          <AddRow
            label={t.eventKindName}
            placeholder={t.eventKindName}
            button={t.save}
            onAdd={(nameAr) => send(`/api/events/${from.id}/save-as-kind`, "POST", { nameAr }, t.kindSaved(nameAr))}
          />
        </section>
      )}
      <Archived
        items={lib.kinds.filter((k) => k.archived)}
        view={view}
        onBack={admin ? (k) => quick(`${PATH}/${k.id}`, "PATCH", { archived: false }) : undefined}
      />
      {toast}
    </>
  );
}

function KindForm({ k, details, send, onClose }: { k: EventKindData; details: DetailDef[]; send: Send; onClose: () => void }) {
  const [x, setX] = useState(k);
  const [sessions, setSessions] = useState(k.sessions.join("\n"));
  const [categories, setCategories] = useState(k.categories.join("\n"));
  const act = useAction(errText);
  const path = `${PATH}/${k.id}`;
  const suggest = (key: string) =>
    setX({ ...x, details: x.details.includes(key) ? x.details.filter((y) => y !== key) : [...x.details, key] });
  const area = (label: string, value: string, set: (v: string) => void) => (
    <label className="field">
      <span>{label}</span>
      <textarea className="input" rows={4} value={value} onChange={(e) => set(e.target.value)} />
      <small>{t.oneLineEach}</small>
    </label>
  );
  return (
    <RowForm
      title={t.editKind}
      act={act}
      ready={Boolean(x.nameAr.trim())}
      onSave={() =>
        send(path, "PATCH", {
          nameAr: x.nameAr,
          nameEn: x.nameEn,
          sessions: lines(sessions),
          categories: lines(categories),
          details: x.details,
        })
      }
      onClose={onClose}
      remove={{ label: t.archive, run: () => send(path, "PATCH", { archived: true }) }}
    >
      <div className="grid2">
        <label className="field">
          <span>{t.eventKindName}</span>
          <input className="input" value={x.nameAr} onChange={(e) => setX({ ...x, nameAr: e.target.value })} />
        </label>
        <label className="field">
          <span>{t.labelEn}</span>
          <input className="input" dir="ltr" value={x.nameEn ?? ""} onChange={(e) => setX({ ...x, nameEn: e.target.value })} />
        </label>
      </div>
      <div className="grid2">
        {area(t.kindSessions, sessions, setSessions)}
        {area(t.kindCategories, categories, setCategories)}
      </div>
      <fieldset className="field">
        <legend>{t.kindDetails}</legend>
        {details.length === 0 && <small>{t.noDetails}</small>}
        {details.map((d) => (
          <label key={d.id} className="switch">
            <span>
              {detailLabel(d)} <KindTag kind={d.kind} />
            </span>
            <input type="checkbox" checked={x.details.includes(d.key)} onChange={() => suggest(d.key)} />
          </label>
        ))}
      </fieldset>
    </RowForm>
  );
}
