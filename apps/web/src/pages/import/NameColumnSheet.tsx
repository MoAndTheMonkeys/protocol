import { useState } from "react";
import { t } from "../../strings.ts";
import { ClosedNotice, Sheet } from "../../ui.tsx";

export function NameColumnSheet({
  header,
  eventId,
  closed,
  libraryFull,
  onName,
  onClose,
}: {
  header: string;
  eventId: string;
  closed: boolean;
  libraryFull: boolean;
  onName: (label: string) => string | null;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(header);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={t.nameTitle} onClose={onClose}>
      {closed && <ClosedNotice eventId={eventId} text={t.commitRefused.event_closed!} unsaved />}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (closed) return;
          const problem = onName(label);
          setError(problem);
          if (!problem) onClose();
        }}
      >
        <label className="field">
          <span>{t.nameLabel}</span>
          <input
            className="input"
            autoFocus
            value={label}
            disabled={closed}
            aria-invalid={error !== null}
            aria-describedby={error ? "name-error" : undefined}
            onChange={(e) => {
              setLabel(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p id="name-error" className="notice err" role="alert">
            {error}
          </p>
        )}
        <p className="sub">{libraryFull ? t.nameHintFull : t.nameHint}</p>
        <div className="row-actions">
          <button className="btn primary" type="submit" disabled={closed}>
            {t.nameUse}
          </button>
          <button className="btn" type="button" onClick={onClose}>
            {t.cancel}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
