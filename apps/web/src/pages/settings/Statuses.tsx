import { useState } from "react";
import { STANDARD_STATUS_WORDS, STATUSES, type Status } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import type { Me } from "../../lib/data.ts";
import { isEn } from "../../lib/i18n.ts";
import { Notice, useAction } from "../../kit.tsx";
import { useSaves } from "./parts.tsx";

export function Statuses({ me }: { me: Me }) {
  const own = me.settings?.statusWords ?? {};
  const [words, setWords] = useState<Record<Status, string>>(() => ({ ...STANDARD_STATUS_WORDS, ...own }));
  const [tentative, setTentative] = useState(me.settings?.tentativeOn ?? true);
  const { send, toast } = useSaves(["me"]);
  const act = useAction((e) => (e instanceof ApiError && e.code === "words_duplicate" ? t.wordsDuplicate : t.errorGeneric));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void act.run(() => send("/api/settings", "PUT", { statusWords: words, tentativeOn: tentative }, t.saved));
      }}
    >
      <div className="words">
        {STATUSES.map((status) => {
          const off = status === "tentative" && !tentative;
          return (
            <label key={status} className={`wordrow${off ? " off" : ""}`}>
              <span className={`tag t-${status}`}>{t.status[status]}</span>
              <input
                className="input"
                dir="auto"
                value={words[status]}
                aria-label={t.wordFor(t.status[status])}
                disabled={off}
                onChange={(e) => setWords({ ...words, [status]: e.target.value })}
              />
            </label>
          );
        })}
      </div>
      <label className="switch">
        <span>
          {t.useTentative(isEn ? t.status.tentative : words.tentative || t.status.tentative)}
          <small>{t.useTentativeHint}</small>
        </span>
        <input type="checkbox" checked={tentative} onChange={(e) => setTentative(e.target.checked)} />
      </label>
      <p className="sub">{t.wordsForArabic}</p>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button className="btn primary" disabled={act.busy}>
          {t.save}
        </button>
        <button type="button" className="btn" onClick={() => setWords({ ...STANDARD_STATUS_WORDS })}>
          {t.resetWords}
        </button>
      </div>
      {toast}
    </form>
  );
}
