import { t } from "../../strings.ts";
import { linkClick } from "../../lib/router.ts";
import { Notice } from "../../kit.tsx";
import { Icon } from "../../ui.tsx";
import { aiLine, type useSheetDraft } from "./useSheetDraft.ts";

export function AiRead({
  sheet,
  rows,
  ready,
  admin,
  disabled,
  locked,
  onBackToRules,
}: {
  sheet: ReturnType<typeof useSheetDraft>;
  rows: number;
  ready: boolean;
  admin: boolean;
  disabled: boolean;
  locked: boolean;
  onBackToRules: () => void;
}) {
  const { layout, tidy, aiNote } = sheet.draft!;
  const doing = sheet.laying ? t.smartReading : tidy?.running ? t.smartTidying(tidy.done, tidy.total) : null;
  if (!ready)
    return (
      <div className="import-ai" id="ai-read">
        {admin ? (
          <details className="smart-off">
            <summary>{t.aiReadOff}</summary>
            <p>
              {t.aiReadOffAdmin}{" "}
              <a href="/setup#import-ai" onClick={linkClick}>
                {t.aiReadTurnOn}
              </a>
            </p>
          </details>
        ) : (
          <p className="smart-off">
            {t.aiReadOff} {t.aiReadOffOther}
          </p>
        )}
      </div>
    );
  return (
    <div className="import-ai" id="ai-read">
      <div className="smart-bar" aria-live="polite">
        {!doing && layout.source === "ai" && (
          <Notice tone="ok">
            {t.smartMapped(layout.headerRow, layout.sectionRows)}{" "}
            <button type="button" className="link" disabled={locked} onClick={onBackToRules}>
              {t.smartUseRules}
            </button>
          </Notice>
        )}
        {!sheet.laying && aiNote && <Notice tone="warn">{aiNote}</Notice>}
        {tidy?.stopped && (
          <Notice tone="warn">
            {aiLine(tidy.stopped)} {t.smartTidyStopped(tidy.done)}
          </Notice>
        )}
        <div className="smart-tidy">
          <button type="button" className="btn small" disabled={disabled || doing !== null} onClick={() => void sheet.readWithAi()}>
            {doing ? <span className="spinner small" /> : <Icon name="spark" size={18} />}
            {doing ?? t.aiRead}
          </button>
          <details className="ai-details">
            <summary>{t.importAiWhatTitle}</summary>
            <p>{t.aiReadHint(rows)}</p>
            <ul className="ai-what">
              {t.importAiWhat.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </div>
  );
}
