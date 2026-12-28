import { useState } from "react";
import type { AnswerWords } from "@protocol/domain";
import { t } from "../../strings.ts";
import { Icon } from "../../ui.tsx";

export function AnswerWordsCard({
  words,
  isAdmin,
  onSave,
}: {
  words: AnswerWords | undefined;
  isAdmin: boolean;
  onSave: (w: AnswerWords) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Record<"confirmed" | "declined", string>>({ confirmed: "", declined: "" });
  const [saved, setSaved] = useState(false);
  if (!words) return null;
  const add = async (kind: "confirmed" | "declined") => {
    const w = draft[kind].trim();
    if (!w) return;
    if (await onSave({ ...words, [kind]: [...words[kind], w] })) {
      setDraft({ ...draft, [kind]: "" });
      setSaved(true);
    }
  };
  const remove = async (kind: "confirmed" | "declined", w: string) => {
    if (await onSave({ ...words, [kind]: words[kind].filter((x) => x !== w) })) setSaved(true);
  };
  return (
    <details className="words">
      <summary>{t.sndWordsTitle}</summary>
      <p className="hint">{t.sndWordsSub}</p>
      {(["confirmed", "declined"] as const).map((kind) => (
        <div key={kind}>
          <div className="lbl">{kind === "confirmed" ? t.sndWordsConfirm : t.sndWordsDecline}</div>
          <div className="chiprow">
            {words[kind].length === 0 && <span className="hint">{t.sndWordsNone}</span>}
            {words[kind].map((w) =>
              isAdmin ? (
                <button key={w} type="button" className="chip" aria-label={t.sndRemoveWord(w)} onClick={() => void remove(kind, w)}>
                  {w} <Icon name="x" size={12} />
                </button>
              ) : (
                <span key={w} className="chip">
                  {w}
                </span>
              ),
            )}
          </div>
          {isAdmin && (
            <div className="row-actions">
              <input
                className="input"
                value={draft[kind]}
                placeholder={t.sndWordsPlaceholder}
                aria-label={kind === "confirmed" ? t.sndWordsConfirm : t.sndWordsDecline}
                onChange={(e) => setDraft({ ...draft, [kind]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void add(kind);
                }}
              />
              <button type="button" className="btn small" onClick={() => void add(kind)}>
                {t.sndWordsAdd}
              </button>
            </div>
          )}
        </div>
      ))}
      {!isAdmin && <p className="hint">{t.sndWordsAdminOnly}</p>}
      {saved && (
        <p className="hint" role="status">
          {t.sndWordsSaved}
        </p>
      )}
    </details>
  );
}
