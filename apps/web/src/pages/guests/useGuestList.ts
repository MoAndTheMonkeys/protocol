import { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { can, emailKey, isReadOnlyEvent, waNumber, type Guest, type GuestPatch, type Role } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { rebase, useEvent, useGuests } from "../../lib/data.ts";
import { filterFields, NO_FILTERS, siftGuests, type Filters } from "../../lib/guestFilters.ts";
import { sortGuests, type SortKey } from "../../lib/guestList.ts";
import { useMessages } from "../../lib/invites.ts";
import { navigate, useSearch } from "../../lib/router.ts";
import { useWide } from "../../lib/wide.ts";
import { useToast } from "../../ui.tsx";

const PAGE = 150;
const FIRST_DRAWN_ROWS = 30;
const FLASH_MS = 1700;
const NOTHING: ReadonlySet<string> = new Set();
const NO_LISTS = { types: [], sessions: [], details: [] };

export type NoteDraft = { value: string; base: Guest };
export type GuestList = ReturnType<typeof useGuestList>;
const closedOr = (e: unknown, other: string) => (e instanceof ApiError && e.code === "event_closed" ? t.closedNotSaved : other);
const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};
export const hasAddress = (g: Guest) => Boolean(waNumber(g.phone) || emailKey(g.email));

function useTeammateFlash({ guests, saves }: Pick<ReturnType<typeof useGuests>, "guests" | "saves">) {
  const seen = useRef<Record<string, number>>({});
  const [flash, setFlash] = useState(NOTHING);
  useEffect(() => {
    const changed = new Set<string>();
    for (const g of guests) {
      const before = seen.current[g.id];
      const mine = ["saving", "saved"].includes(saves[g.id]?.state ?? "") || rebase(g.id, before ?? g.version) >= g.version;
      if (before !== undefined && g.version > before && !mine) changed.add(g.id);
      seen.current[g.id] = g.version;
    }
    if (changed.size) setFlash(changed);
  }, [guests, saves]);
  useEffect(() => {
    if (!flash.size) return;
    const id = setTimeout(() => setFlash(NOTHING), FLASH_MS);
    return () => clearTimeout(id);
  }, [flash]);
  return flash;
}

export function useGuestList(eventId: string, role: Role) {
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  const { show: say, node: toast } = useToast();
  const wide = useWide();
  const readsMessages = can(role, "message.read");
  const msgs = useMessages(eventId, readsMessages);

  const [filters, setFilters] = useState(NO_FILTERS);
  const [sortBy, setSortBy] = useState<SortKey>("importance");
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(NOTHING);
  const [drafts, setDrafts] = useState<Record<string, NoteDraft | undefined>>({});
  const flash = useTeammateFlash(sync);

  const lists = ev.data ?? NO_LISTS;
  const fields = useMemo(() => filterFields(lists, readsMessages ? msgs.latest : null), [lists, readsMessages, msgs.latest]);
  const sorted = useMemo(() => sortGuests(sync.guests, sortBy), [sync.guests, sortBy]);
  const settled = useDeferredValue(filters);
  const sifted = useMemo(() => siftGuests(sorted, settled, fields, lists), [sorted, settled, fields, lists]);

  const [drawnFor, setDrawnFor] = useState(settled);
  useEffect(() => startTransition(() => setDrawnFor(settled)), [settled]);
  const drawn = drawnFor === settled ? limit : FIRST_DRAWN_ROWS;

  const readOnly = Boolean(ev.data && isReadOnlyEvent(ev.data.status));
  const canSelect = can(role, "invite.send") && !readOnly;
  const choosing = canSelect && (selecting || selected.size > 0);
  const reachable = (g: Guest) => !msgs.stopped.has(g.id) && hasAddress(g);

  const filter = useCallback((change: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...change }));
    setLimit(PAGE);
  }, []);
  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelected(NOTHING);
  }, []);
  const toggleSelected = useCallback((id: string) => setSelected((x) => toggled(x, id)), []);
  const toggleOpen = useCallback((id: string) => setOpenId((x) => (x === id ? null : id)), []);
  const setDraft = useCallback((id: string, draft: NoteDraft | undefined) => setDrafts((d) => ({ ...d, [id]: draft })), []);
  const update = sync.update;
  const save = useCallback((base: Guest, changes: GuestPatch) => void update(base, changes), [update]);

  async function remove(g: Guest) {
    try {
      const removed = await sync.remove(g);
      setOpenId(null);
      const undo = () => void sync.restore(removed).catch((e) => say({ text: closedOr(e, t.saveFailed) }));
      say({ text: t.guestDeleted, action: { label: t.undo, run: undo } });
    } catch (e) {
      say({ text: closedOr(e, e instanceof ApiError && e.status === 409 ? t.conflictTitle : t.saveFailed) });
    }
  }

  const asked = new URLSearchParams(useSearch()).get("guest");
  const loaded = Boolean(ev.data && sync.query.data);
  const reveal = useRef<string | null>(null);
  useEffect(() => {
    if (!asked || !loaded) return;
    navigate(`/e/${eventId}`, { replace: true });
    if (!sorted.some((g) => g.id === asked)) return say({ text: t.guestNotHere });
    const isAsked = (g: Guest) => g.id === asked;
    const hidden = !sifted.shown.some(isAsked);
    if (hidden) setFilters(NO_FILTERS);
    const place = (hidden ? sorted : sifted.shown).findIndex(isAsked);
    setLimit((n) => Math.max(n, Math.ceil((place + 1) / PAGE) * PAGE));
    stopSelecting();
    setOpenId(asked);
    reveal.current = asked;
  }, [asked, loaded, eventId, sorted, sifted, say, stopSelecting]);
  useEffect(() => {
    const row = reveal.current && document.getElementById(`guest-${reveal.current}`);
    if (!row) return;
    reveal.current = null;
    void row.scrollIntoView({ block: "center" });
  });

  return {
    eventId,
    role,
    ev,
    sync,
    msgs,
    say,
    toast,
    wide,
    readsMessages,
    fields,
    filters,
    filter,
    sifted,
    sortBy,
    setSortBy,
    rows: useMemo(() => sifted.shown.slice(0, drawn), [sifted, drawn]),
    hiddenRows: Math.min(PAGE, sifted.shown.length - limit),
    showMore: () => setLimit(limit + PAGE),
    readOnly,
    canSelect,
    choosing,
    reachable,
    selected,
    select: (guests: readonly Guest[]) => setSelected(new Set([...selected, ...guests.filter(reachable).map((g) => g.id)])),
    startSelecting: () => {
      setSelecting(true);
      setOpenId(null);
    },
    stopSelecting,
    toggleSelected,
    open: openId ? sync.guests.find((g) => g.id === openId) : undefined,
    setOpenId,
    toggleOpen,
    drafts,
    setDraft,
    flash,
    save,
    remove,
  };
}
