import { CARD_FONTS, NAME_OFFSET, NAME_SIZE, type CardFont, type CardLayout, type CardPosition } from "@protocol/domain";
import { t } from "../../strings.ts";
import { familyOf } from "../../lib/cardRender.ts";
import { Icon } from "../../ui.tsx";
import type { CardDraft } from "./CardCanvas.tsx";

export const GROUPS = ["bg", "font", "text", "when", "layout"] as const;
export type Group = (typeof GROUPS)[number];
type SetLayout = (p: Partial<CardLayout>) => void;
type Part = { l: CardLayout; set: SetLayout; canEdit: boolean };

function Background({
  l,
  set,
  canEdit,
  busy,
  uploaded,
  onUpload,
  onRemoveUpload,
}: Part & { busy: boolean; uploaded: string | null; onUpload: (f: File) => void; onRemoveUpload: () => void }) {
  const own = { brand: t.cardBgBrand, art1: t.cardBgArt1, art2: t.cardBgArt2, art3: t.cardBgArt3 };
  return (
    <>
      <div className="sx-bgs">
        {(Object.keys(own) as (keyof typeof own)[]).map((id) => (
          <button
            key={id}
            type="button"
            className={`sx-bg bg-${id}`}
            aria-pressed={l.background === id}
            disabled={!canEdit}
            onClick={() => set({ background: id })}
          >
            <span />
            {own[id]}
          </button>
        ))}
        <label className={`sx-bg bg-upload${canEdit ? "" : " off"}${l.background === "upload" ? " on" : ""}`}>
          <span>{uploaded ? <img src={uploaded} alt="" /> : <Icon name="upload" />}</span>
          {t.cardBgUpload}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sx-hidden"
            disabled={!canEdit || busy}
            data-testid="card-bg-file"
            onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
          />
        </label>
      </div>
      {uploaded && canEdit && (
        <button type="button" className="link danger" disabled={busy} onClick={onRemoveUpload}>
          <Icon name="trash" size={16} />
          {t.cardBgRemove}
        </button>
      )}
    </>
  );
}

function Fonts({ font, canEdit, onPick }: { font: CardFont; canEdit: boolean; onPick: (f: CardFont) => void }) {
  return (
    <div className="sx-fonts">
      {CARD_FONTS.map((f) => (
        <button key={f} type="button" aria-pressed={font === f} disabled={!canEdit} onClick={() => onPick(f)}>
          <b style={{ fontFamily: `"${familyOf(f)}", sans-serif` }}>{t.cardFontSample}</b>
          <small>{t.cardFontName[f]}</small>
        </button>
      ))}
    </div>
  );
}

function TwoTongues({ label, name, area, l, set, canEdit }: Part & { label: string; name: "title" | "line" | "place"; area?: boolean }) {
  const Input = area ? "textarea" : "input";
  const shared = { className: "input", rows: area ? 3 : undefined, disabled: !canEdit };
  const v = l[name];
  return (
    <div className="grid2">
      <label className="field">
        <span>{label}</span>
        <Input {...shared} dir="rtl" value={v.ar} onChange={(e) => set({ [name]: { ...v, ar: e.target.value } })} />
      </label>
      <label className="field">
        <span>
          {label} ({t.inEnglish})
        </span>
        <Input {...shared} dir="ltr" value={v.en ?? ""} onChange={(e) => set({ [name]: { ...v, en: e.target.value || null } })} />
      </label>
    </div>
  );
}

function PlaceAndTime(part: Part) {
  const { l, set, canEdit } = part;
  const field = (label: string, key: "date" | "time" | "mapUrl", input: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        value={l[key] ?? ""}
        disabled={!canEdit}
        onChange={(e) => set({ [key]: e.target.value.trim() || null })}
        {...input}
      />
    </label>
  );
  const toggle = (label: string, hint: string, key: "showCalendar" | "showPlace") => (
    <label className="switch">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <input type="checkbox" checked={l[key]} disabled={!canEdit} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  );
  return (
    <>
      <div className="grid2 pair">
        {field(t.cardDate, "date", { type: "date" })}
        {field(t.cardTime, "time", { type: "time" })}
      </div>
      <TwoTongues {...part} label={t.cardFieldPlace} name="place" />
      {field(t.cardMap, "mapUrl", { dir: "ltr", inputMode: "url", placeholder: "https://" })}
      {toggle(t.cardCalendar, t.cardCalendarHint, "showCalendar")}
      {toggle(t.cardShowPlace, t.cardShowPlaceHint, "showPlace")}
      <p className="sx-note">{t.cardReplyNote}</p>
    </>
  );
}

function Layout({ l, set, canEdit }: Part) {
  const slider = (label: React.ReactNode, key: "nameSize" | "nameOffset", range: { min: number; max: number; step: number }) => (
    <label className="field">
      <span>{label}</span>
      <input type="range" {...range} value={l[key]} disabled={!canEdit} onChange={(e) => set({ [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <>
      <div className="seg sx-position" role="group" aria-label={t.cardPosition}>
        {(["top", "middle", "bottom"] as CardPosition[]).map((k) => (
          <button key={k} type="button" aria-pressed={l.position === k} disabled={!canEdit} onClick={() => set({ position: k })}>
            {t.cardPos[k]}
          </button>
        ))}
      </div>
      {slider(
        <>
          {t.cardNameSize} <b dir="ltr">{l.nameSize}%</b>
        </>,
        "nameSize",
        NAME_SIZE,
      )}
      {slider(t.cardNameHeight, "nameOffset", { ...NAME_OFFSET, step: 4 })}
      <p className="sx-note">{t.cardLongNote}</p>
    </>
  );
}

export function DesignGroup({
  group,
  draft,
  setFont,
  setLayout,
  canEdit,
  ...picture
}: {
  group: Group;
  draft: CardDraft;
  setFont: (f: CardFont) => void;
  setLayout: SetLayout;
  canEdit: boolean;
  busy: boolean;
  uploaded: string | null;
  onUpload: (f: File) => void;
  onRemoveUpload: () => void;
}) {
  const part: Part = { l: draft.layout, set: setLayout, canEdit };
  if (group === "bg") return <Background {...part} {...picture} />;
  if (group === "font") return <Fonts font={draft.font} canEdit={canEdit} onPick={setFont} />;
  if (group === "when") return <PlaceAndTime {...part} />;
  if (group === "layout") return <Layout {...part} />;
  return (
    <>
      <TwoTongues {...part} label={t.cardFieldTitle} name="title" />
      <TwoTongues {...part} label={t.cardFieldLine} name="line" area />
      <p className="sx-note">{t.cardNameNote}</p>
    </>
  );
}
