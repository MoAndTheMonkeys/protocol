import { useEffect } from "react";

const TYPING = 'input:not([type="checkbox"]), select, textarea, [contenteditable="true"]';
const rowButtons = () => [...document.querySelectorAll<HTMLElement>("li.guest > button.row")];
const guestOf = (el: Element | null | undefined) => el?.closest<HTMLElement>("li.guest")?.dataset.guest;

export function useListKeys({ openId, setOpenId, close }: { openId: string | null; setOpenId: (id: string) => void; close: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || at?.closest('[role="dialog"], [role="menu"]')) return;
      const inPanel = Boolean(at?.closest(".gpanel"));
      const typing = Boolean(at?.matches(TYPING));
      if (typing && !(inPanel && e.key === "Escape")) return;
      if (e.key === "Escape" && openId) {
        close();
        document.querySelector<HTMLElement>(`#guest-${CSS.escape(openId)} > button.row`)?.focus();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      const from = guestOf(at) ?? openId;
      if (!step || !from) return;
      const rows = rowButtons();
      const next = rows[rows.findIndex((row) => guestOf(row) === from) + step];
      if (!next) return;
      e.preventDefault();
      if (inPanel) void next.scrollIntoView({ block: "nearest" });
      else next.focus();
      if (openId) setOpenId(guestOf(next)!);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, setOpenId, close]);
}
