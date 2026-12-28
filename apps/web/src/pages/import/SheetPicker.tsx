import { useEffect, useRef, useState } from "react";
import { t } from "../../strings.ts";
import { isTable, pastedSheet } from "../../lib/guestImport.ts";
import { Notice } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";

const EXCEL_AND_CSV = ".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";
const TYPING = 'input, textarea, select, [contenteditable], [role="dialog"]';

export function SheetPicker({
  started,
  reading,
  disabled,
  onFile,
}: {
  started: boolean;
  reading: boolean;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [nothingPasted, setNothingPasted] = useState(false);
  const take = useRef(onFile);
  take.current = (file) => {
    setNothingPasted(false);
    if (!disabled) onFile(file);
  };
  const paste = useRef<(text: string) => void>(() => {});
  paste.current = (text) => (isTable(text) ? take.current(pastedSheet(text, t.pastedName)) : setNothingPasted(true));

  useEffect(() => {
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setOver(e.type === "dragover");
      const file = e.type === "drop" ? e.dataTransfer.files[0] : undefined;
      if (file) take.current(file);
    };
    const left = (e: DragEvent) => !e.relatedTarget && setOver(false);
    window.addEventListener("dragover", drag);
    window.addEventListener("drop", drag);
    window.addEventListener("dragleave", left);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("drop", drag);
      window.removeEventListener("dragleave", left);
    };
  }, []);

  useEffect(() => {
    if (started || disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(TYPING)) return;
      const file = e.clipboardData?.files[0];
      if (file) take.current(file);
      else paste.current(e.clipboardData?.getData("text/plain") ?? "");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [started, disabled]);

  const choose = () => input.current?.click();
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        disabled={disabled}
        accept={EXCEL_AND_CSV}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) take.current(file);
        }}
      />
      {started ? (
        <button type="button" className="link" disabled={disabled} onClick={choose}>
          {reading && <span className="spinner small" />}
          {t.otherFile}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="import-drop"
            aria-label={t.chooseFile}
            aria-describedby="import-drop-hint"
            disabled={disabled}
            onClick={choose}
          >
            {reading ? <span className="spinner" /> : <Icon name="upload" size={32} />}
            <b>{t.chooseFile}</b>
            <span id="import-drop-hint">
              {t.dropHint}
              <span className="mouse-only"> {t.dropHintDesk}</span>
            </span>
          </button>
          <button
            type="button"
            className="btn import-paste"
            disabled={disabled}
            onClick={() =>
              void Promise.resolve(navigator.clipboard?.readText())
                .then((text) => paste.current(text ?? ""))
                .catch(() => setNothingPasted(true))
            }
          >
            <Icon name="copy" />
            {t.pasteRows}
          </button>
          {nothingPasted && <Notice tone="warn">{t.pasteNothing}</Notice>}
        </>
      )}
      {over && !disabled && (
        <div className="import-over" aria-hidden="true">
          <Icon name="upload" size={40} />
          <b>{t.dropHere}</b>
        </div>
      )}
    </>
  );
}
