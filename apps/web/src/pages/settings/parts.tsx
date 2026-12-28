import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { Notice, useAction, type Act } from "../../kit.tsx";
import { Icon, useToast } from "../../ui.tsx";

export const errText = (e: unknown) => (e instanceof ApiError && e.code === "name_taken" ? t.nameTaken : t.errorGeneric);

export const eventSettingsError = (e: unknown, closedText = t.eventSettingsClosed) =>
  e instanceof ApiError && e.code === "event_closed" ? closedText : errText(e);

export type Send = (path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: object, done?: string) => Promise<void>;

export function useSaves(reads: string[], says: (e: unknown) => string = errText) {
  const qc = useQueryClient();
  const toast = useToast();
  const send: Send = async (path, method, body, done) => {
    await api(path, { method, body });
    await Promise.all(reads.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    if (done) toast.show({ text: done });
  };
  const sending = useRef(false);
  const quick = async (...sent: Parameters<Send>) => {
    if (sending.current) return;
    sending.current = true;
    await send(...sent).catch((e: unknown) => toast.show({ text: says(e) }));
    sending.current = false;
  };
  return { send, quick, toast: toast.node };
}

export type RowView = { name: string; marks?: ReactNode; note?: string; swatch?: string; more?: ReactNode };

const RowText = ({ view }: { view: RowView }) => (
  <>
    {view.swatch && <span className="sw" style={{ "--c": view.swatch } as CSSProperties} />}
    <span className="grow">
      <b>{view.name}</b>
      {view.marks}
      {view.note && <small>{view.note}</small>}
      {view.more}
    </span>
  </>
);

export function SetList<T extends { id: string }>({
  label,
  items,
  view,
  editor,
  onOrder,
  locked = false,
  empty,
}: {
  label: string;
  items: T[];
  view: (item: T) => RowView;
  editor?: (item: T, close: () => void) => ReactNode;
  onOrder?: (ids: string[]) => Promise<void>;
  locked?: boolean;
  empty: string;
}) {
  const [open, setOpen] = useState<Record<string, T>>({});
  const [reorder, setOrdering] = useState(false);
  const ordering = reorder && !locked;
  const list = useRef<HTMLUListElement>(null);
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => {
    if (closed) list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(closed)}"]`)?.focus();
  }, [closed]);
  const close = (id: string) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setOpen((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)));
    setClosed(id);
  };
  const move = (from: number, by: number) => {
    const ids = items.map((x) => x.id);
    ids.splice(from + by, 0, ...ids.splice(from, 1));
    void onOrder?.(ids);
  };
  const removedWhileOpen = Object.values(open).filter((x) => !items.some((y) => y.id === x.id));
  return (
    <>
      {onOrder && !locked && items.length > 1 && (
        <div className="setlist-tools">
          <button type="button" className="link" aria-pressed={ordering} onClick={() => setOrdering(!ordering)}>
            {ordering ? t.orderDone : t.orderList}
          </button>
        </div>
      )}
      {items.length + removedWhileOpen.length === 0 ? (
        <p className="set-none">{empty}</p>
      ) : (
        <ul className="setlist" aria-label={label} ref={list}>
          {[...items, ...removedWhileOpen].map((x, i) =>
            open[x.id] && editor ? (
              <li key={x.id} className="libitem open">
                {editor(open[x.id]!, () => close(x.id))}
              </li>
            ) : (
              <li key={x.id} className="libitem">
                {editor && !ordering ? (
                  <button
                    type="button"
                    className="lib-open"
                    data-row={x.id}
                    disabled={locked}
                    onClick={() => {
                      setClosed(null);
                      setOpen({ ...open, [x.id]: x });
                    }}
                  >
                    <RowText view={view(x)} />
                    <span className="lib-edit">{t.edit}</span>
                  </button>
                ) : (
                  <RowText view={view(x)} />
                )}
                {ordering && (
                  <span className="ord">
                    <button type="button" aria-label={t.up} disabled={i === 0 || i >= items.length} onClick={() => move(i, -1)}>
                      <Icon name="chev" />
                    </button>
                    <button type="button" aria-label={t.down} disabled={i >= items.length - 1} onClick={() => move(i, 1)}>
                      <Icon name="chev" />
                    </button>
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </>
  );
}

export const KEEP_OPEN = Symbol("the row stays open");

export function RowForm({
  title,
  act,
  ready,
  onSave,
  onClose,
  remove,
  children,
}: {
  title: string;
  act: Act;
  ready: boolean;
  onSave: () => Promise<unknown>;
  onClose: () => void;
  remove?: { label: string; run: () => Promise<unknown>; disabled?: boolean };
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector<HTMLElement>("input:not(:disabled)")?.focus(), []);
  const finish = async (work: () => Promise<unknown>) => {
    let result: unknown;
    const worked = await act.run(async () => {
      result = await work();
    });
    if (worked && result !== KEEP_OPEN) onClose();
  };
  return (
    <form
      ref={form}
      className="rowform"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !act.busy) void finish(onSave);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || act.busy) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <h3>{title}</h3>
      {children}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="rowform-foot">
        <button className="btn primary" disabled={act.busy || !ready}>
          {t.save}
        </button>
        <button type="button" className="btn" disabled={act.busy} onClick={onClose}>
          {t.cancel}
        </button>
        {remove && (
          <button type="button" className="btn danger" disabled={act.busy || remove.disabled} onClick={() => void finish(remove.run)}>
            {remove.label}
          </button>
        )}
      </div>
    </form>
  );
}

export function AddRow({
  label,
  placeholder,
  onAdd,
  refuse,
  says = errText,
  locked = false,
  button,
  children,
}: {
  label: string;
  placeholder: string;
  onAdd: (name: string) => Promise<unknown>;
  refuse?: (name: string) => string | null;
  says?: (e: unknown) => string;
  locked?: boolean;
  button?: string;
  children?: ReactNode;
}) {
  const [name, setName] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const act = useAction(says);
  const problem = locked ? null : (refusal ?? act.error);
  const add = async () => {
    const typed = name.trim();
    if (!typed || act.busy) return;
    const refused = refuse?.(typed) ?? null;
    setRefusal(refused);
    if (!refused && (await act.run(() => onAdd(typed)))) setName("");
  };
  return (
    <form
      className="addform"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      {locked && name && <Notice tone="warn">{t.belowNotSaved}</Notice>}
      <div className="addrow">
        <input
          className="input"
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={problem !== null}
          value={name}
          disabled={locked}
          onChange={(e) => {
            setName(e.target.value);
            setRefusal(null);
            act.clear();
          }}
        />
        {children}
        <button className="btn" disabled={locked || act.busy || !name.trim()}>
          {!button && <Icon name="plus" />}
          {button ?? t.add}
        </button>
      </div>
      {problem && <Notice tone="err">{problem}</Notice>}
    </form>
  );
}

export function Archived<T extends { id: string }>({
  items,
  view,
  onBack,
}: {
  items: T[];
  view: (item: T) => RowView;
  onBack?: (item: T) => Promise<void>;
}) {
  if (items.length === 0) return null;
  return (
    <details className="set-more">
      <summary className="link">
        {t.archived} ({items.length})
      </summary>
      <p className="sub">{t.archivedNote}</p>
      <ul className="setlist">
        {items.map((x) => (
          <li key={x.id} className="libitem archived">
            <RowText view={{ ...view(x), note: undefined, more: undefined }} />
            {onBack && (
              <button type="button" className="btn small" onClick={() => void onBack(x)}>
                {t.unarchive}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
