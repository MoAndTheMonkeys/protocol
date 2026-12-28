import { screen, ScreenWait } from "../screen.tsx";
import { t } from "../strings.ts";
import { useSupportUnread } from "../lib/support.ts";

export function HelpButton({ onClick, open }: { onClick: () => void; open: boolean }) {
  const unread = useSupportUnread(!open);
  const n = open ? 0 : (unread.data ?? 0);
  return (
    <button
      type="button"
      className="helpbtn"
      onClick={onClick}
      aria-label={n ? `${t.helpLabel}. ${t.helpUnread(n)}` : t.helpLabel}
      aria-expanded={open}
    >
      <span className="q" aria-hidden="true">
        {t.helpMark}
      </span>
      <span className="helpword">{t.help}</span>
      {n > 0 && (
        <span className="badge" aria-hidden="true">
          {n}
        </span>
      )}
    </button>
  );
}

const SupportChat = screen(() => import("./Support.tsx"), "SupportChat");

export function HelpChat({ onClose }: { onClose: () => void }) {
  return (
    <ScreenWait.Provider value={null}>
      <SupportChat onClose={onClose} />
    </ScreenWait.Provider>
  );
}
