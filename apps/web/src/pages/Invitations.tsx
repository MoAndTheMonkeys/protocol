import { useState } from "react";
import { answersOpen, can } from "@protocol/domain";
import { t } from "../strings.ts";
import { useEvent, useGuests, type Me } from "../lib/data.ts";
import { fmtDateTime } from "../lib/format.ts";
import { evName } from "../lib/i18n.ts";
import { useMessages, useRefreshSends, useSends } from "../lib/invites.ts";
import { useTitle } from "../lib/router.ts";
import { PageHead } from "../kit.tsx";
import { PageError, PageLoading, useToast } from "../ui.tsx";
import { AutoCard } from "./invites/AutoCard.tsx";
import { sentText, type Submitted } from "./invites/compose.tsx";
import { NewSend } from "./invites/NewSend.tsx";
import { Results, sentRows } from "./invites/Results.tsx";
import { SenderExport } from "./invites/SenderExport.tsx";
import { useNewSend } from "./invites/useNewSend.ts";

type Tab = "new" | "results" | "auto";

export function Invitations({ eventId, me }: { eventId: string; me: Me }) {
  const role = me.role!;
  const canSend = can(role, "invite.send");
  const canHandOver = canSend && me.grants.includes("guest.exportPhones") && me.grants.includes("guest.import");
  const ev = useEvent(eventId);
  const sync = useGuests(eventId);
  const msgs = useMessages(eventId);
  const past = useSends(eventId);
  const refresh = useRefreshSends(eventId);
  const toaster = useToast();
  const [tab, setTab] = useState<Tab>(canSend ? "new" : "results");
  const s = useNewSend(eventId, sync.guests, msgs, canSend);
  useTitle(t.invTitle);

  if (ev.isLoading || (sync.query.isLoading && !sync.query.data)) return <PageLoading />;
  if (!ev.data) return <PageError title={t.invTitle} what={t.loadWhat.invitations} onRetry={() => void ev.refetch()} />;
  const event = ev.data;
  const open = answersOpen(event.status);
  const sends = past.data ?? [];
  const rows = sentRows(msgs.latest, sync.guests);
  const toast = (text: string) => toaster.show({ text });
  const go = (next: Tab) => {
    setTab(next);
    void window.scrollTo(0, 0);
  };
  const onSent = (res: Submitted) => {
    s.sent();
    refresh();
    go("results");
    toast(res.scheduled ? t.scheduledResult(fmtDateTime(res.scheduled)) : sentText(res));
  };
  const tabs: [Tab, string, number?][] = [
    ...(canSend ? [["new", t.invNew] as [Tab, string]] : []),
    ["results", t.invResults, rows.filter(({ stage }) => stage !== "none").length],
    ["auto", t.auTab],
  ];

  return (
    <main className="page wide invitations">
      <PageHead title={t.invTitle} />
      <div className="seg" role="tablist" aria-label={t.invTitle}>
        {tabs.map(([key, name, n]) => (
          <button key={key} type="button" role="tab" aria-pressed={tab === key} aria-selected={tab === key} onClick={() => setTab(key)}>
            {name}
            {n !== undefined && <b>{n}</b>}
          </button>
        ))}
      </div>
      {tab === "auto" && (
        <AutoCard
          eventId={eventId}
          startsOn={event.startsOn}
          hasTime={event.sessions.some((x) => Boolean(x.startsAt))}
          notInvited={s.notInvited}
          onToast={toast}
          onSaved={refresh}
        />
      )}
      {tab === "new" && (
        <>
          <NewSend s={s} event={event} me={me} role={role} open={open} stopped={msgs.stopped} onSent={onSent} />
          {canHandOver && (
            <SenderExport
              eventId={eventId}
              eventName={evName(event)}
              list={s.list}
              stopped={msgs.stopped}
              open={open}
              exports={sends.filter((x) => x.handoff !== null)}
              onDone={refresh}
              toast={toast}
            />
          )}
        </>
      )}
      {tab === "results" && (
        <Results
          eventId={eventId}
          rows={rows}
          strayReplies={msgs.strayReplies}
          sends={sends}
          s={s}
          canSend={canSend}
          canHandOver={canHandOver}
          open={open}
          onCompose={() => go("new")}
          refresh={refresh}
          toast={toast}
        />
      )}
      {event.isSample && <p className="foot">{t.footFake}</p>}
      {toaster.node}
    </main>
  );
}
