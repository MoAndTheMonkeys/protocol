import { useState, type CSSProperties } from "react";
import { CATEGORY_COLORS, knownCategoryEn, sameName, type CategoryData } from "@protocol/domain";
import { t } from "../../strings.ts";
import type { Library } from "../../lib/data.ts";
import { typeName } from "../../lib/i18n.ts";
import { Notice, useAction } from "../../kit.tsx";
import { AddRow, Archived, errText, RowForm, SetList, useSaves, type RowView, type Send } from "./parts.tsx";

const PATH = "/api/library/categories";

export const sameCategory = (c: { name: string; nameEn?: string | null }, typed: string) => {
  const en = c.nameEn || knownCategoryEn(c.name);
  return sameName(c.name, typed) || (!!en && sameName(en, typed));
};

export function Categories({ lib, admin }: { lib: Library; admin: boolean }) {
  const { send, quick, toast } = useSaves(["library"]);
  const live = lib.categories.filter((c) => !c.archived);
  const archived = lib.categories.filter((c) => c.archived);
  const view = (c: CategoryData): RowView => {
    const shown = typeName(c);
    const other = shown === c.name ? c.nameEn : c.name;
    return {
      name: shown,
      note: [other !== shown && other, t.eventsUsing(lib.usage.categories[c.id] ?? 0, lib.usage.events)].filter(Boolean).join(" · "),
      swatch: c.color,
    };
  };
  const addOrBringBack = (name: string) => {
    const hidden = archived.find((c) => sameCategory(c, name));
    return hidden ? send(`${PATH}/${hidden.id}`, "PATCH", { archived: false }) : send(PATH, "POST", { name });
  };
  return (
    <>
      <SetList
        label={t.settingsPlace.categories.label}
        items={live}
        view={view}
        editor={
          admin
            ? (c, close) => <CategoryForm c={c} taken={live.filter((x) => x.id !== c.id).map((x) => x.name)} send={send} onClose={close} />
            : undefined
        }
        onOrder={admin ? (ids) => quick(`${PATH}/order`, "PUT", { ids: [...ids, ...archived.map((c) => c.id)] }) : undefined}
        empty={t.noCategories}
      />
      {admin && (
        <AddRow
          label={t.newCategory}
          placeholder={t.newCategoryPh}
          refuse={(name) => (live.some((c) => sameCategory(c, name)) ? t.nameTaken : null)}
          onAdd={addOrBringBack}
        />
      )}
      <Archived items={archived} view={view} onBack={admin ? (c) => quick(`${PATH}/${c.id}`, "PATCH", { archived: false }) : undefined} />
      {toast}
    </>
  );
}

function CategoryForm({ c, taken, send, onClose }: { c: CategoryData; taken: string[]; send: Send; onClose: () => void }) {
  const [x, setX] = useState(c);
  const act = useAction(errText);
  const clash = taken.some((n) => sameName(n, x.name));
  const path = `${PATH}/${c.id}`;
  return (
    <RowForm
      title={t.editCategory}
      act={act}
      ready={Boolean(x.name.trim()) && !clash}
      onSave={() => send(path, "PATCH", { name: x.name, nameEn: x.nameEn ?? "", color: x.color })}
      onClose={onClose}
      remove={{ label: t.archive, run: () => send(path, "PATCH", { archived: true }) }}
    >
      <div className="grid2">
        <label className="field">
          <span>{t.categoryName}</span>
          <input className="input" dir="rtl" value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} />
        </label>
        <label className="field">
          <span>{t.labelEn}</span>
          <input
            className="input"
            dir="ltr"
            value={x.nameEn ?? ""}
            placeholder="VIPs"
            onChange={(e) => setX({ ...x, nameEn: e.target.value })}
          />
        </label>
      </div>
      {clash && <Notice tone="warn">{t.nameTaken}</Notice>}
      <div className="field">
        <span>{t.color}</span>
        <div className="colorpick">
          {CATEGORY_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={t.colorName[color] ?? t.colorOther}
              title={t.colorName[color] ?? t.colorOther}
              aria-pressed={x.color === color}
              style={{ "--c": color } as CSSProperties}
              onClick={() => setX({ ...x, color })}
            />
          ))}
        </div>
      </div>
    </RowForm>
  );
}
