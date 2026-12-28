import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { can, normalizeArabic, type EventSummary } from "@protocol/domain";
import { t } from "./strings.ts";
import { guestsQuery } from "./lib/data.ts";
import { fmtEventDay } from "./lib/format.ts";
import { guestSearch, sortGuests } from "./lib/guestList.ts";
import { evName } from "./lib/i18n.ts";
import { linksOf, menuFor, settingsPlaces, type MenuContext } from "./lib/menu.ts";
import { navigate } from "./lib/router.ts";
import { holdDialogKeys, Icon, StatusTag, type IconName } from "./ui.tsx";

type Hit = { key: string; href: string; label: string; note?: React.ReactNode; icon: IconName };
const MOST_PER_GROUP = 6;

export function QuickFind({ menu, events, onClose }: { menu: MenuContext; events: EventSummary[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const qc = useQueryClient();
  const readsGuests = can(menu.role, "guest.read") && Boolean(menu.eventId);
  const guests = useQuery({ ...guestsQuery(qc, menu.eventId), enabled: readsGuests, refetchInterval: false, staleTime: 30_000 });
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const letGo = holdDialogKeys(box.current!, close);
    box.current!.querySelector("input")!.focus();
    return () => {
      letGo();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const sorted = useMemo(() => sortGuests(Object.values(guests.data?.byId ?? {})), [guests.data]);
  const word = normalizeArabic(q);
  const says = (...parts: (string | null | undefined)[]) => normalizeArabic(parts.filter(Boolean).join(" ")).includes(word);
  const { top, groups: menuGroups } = menuFor(menu);
  const pages: Hit[] = [...linksOf([...top, ...menuGroups]), ...settingsPlaces(menu.role)]
    .filter((l) => says(l.label))
    .map((l) => ({ ...l, key: `page:${l.id}` }));
  const eventHref = (id: string) =>
    can(menu.role, "guest.read") ? `/e/${id}` : can(menu.role, "dashboard.read") ? `/e/${id}/dashboard` : `/e/${id}/door`;
  const eventHits: Hit[] = events
    .filter((e) => says(e.nameAr, e.nameEn, e.venue))
    .map((e) => ({ key: `event:${e.id}`, href: eventHref(e.id), label: evName(e), note: fmtEventDay(e.startsOn), icon: "calendar" }));
  const isHit = guestSearch(q);
  const guestHits: Hit[] = word
    ? sorted
        .filter((g) => isHit(g))
        .slice(0, MOST_PER_GROUP)
        .map((g) => ({
          key: `guest:${g.id}`,
          href: `/e/${menu.eventId}?guest=${g.id}`,
          label: [g.honorific, g.name].filter(Boolean).join(" "),
          note: <StatusTag status={g.status} />,
          icon: "users",
        }))
    : [];
  const groups = [
    { title: t.findGuests, hits: guestHits },
    { title: t.findEvents, hits: eventHits.slice(0, MOST_PER_GROUP) },
    { title: t.findPages, hits: word ? pages.slice(0, MOST_PER_GROUP) : pages },
  ].filter((g) => g.hits.length > 0);
  const all = groups.flatMap((g) => g.hits);
  const chosen = all[Math.min(at, all.length - 1)];
  useEffect(() => {
    void box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [chosen?.key]);
  const go = (hit: Hit) => {
    onClose();
    navigate(hit.href);
  };

  return (
    <div className="find-back" onClick={onClose}>
      <div ref={box} className="find" role="dialog" aria-modal="true" aria-label={t.find} onClick={(e) => e.stopPropagation()}>
        <div className="find-in">
          <Icon name="search" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-controls="find-hits"
            aria-activedescendant={chosen ? `find-${chosen.key}` : undefined}
            aria-label={t.findPlaceholder}
            placeholder={t.findPlaceholder}
            value={q}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            onChange={(e) => {
              setQ(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && chosen) go(chosen);
              const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              if (!step || !all.length) return;
              e.preventDefault();
              setAt((Math.min(at, all.length - 1) + step + all.length) % all.length);
            }}
          />
          <button type="button" className="iconbtn" aria-label={t.close} onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div id="find-hits" className="find-hits" role="listbox" aria-label={t.find}>
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <div className="find-title" aria-hidden="true">
                {g.title}
              </div>
              {g.hits.map((h) => (
                <div
                  key={h.key}
                  id={`find-${h.key}`}
                  role="option"
                  aria-selected={h.key === chosen?.key}
                  className="find-hit"
                  onPointerMove={() => setAt(all.indexOf(h))}
                  onClick={() => go(h)}
                >
                  <Icon name={h.icon} size={18} />
                  <span>{h.label}</span>
                  {h.note && <small>{h.note}</small>}
                </div>
              ))}
            </div>
          ))}
          {all.length === 0 && <p className="empty">{t.findNone(q.trim())}</p>}
        </div>
        <p className="find-keys">{t.findKeys}</p>
      </div>
    </div>
  );
}
