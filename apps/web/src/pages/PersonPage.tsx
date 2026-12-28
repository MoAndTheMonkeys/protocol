import { useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { can, canAsMember, isReadOnlyEvent, riyadhToday, type Role } from "@protocol/domain";
import { t } from "../strings.ts";
import { pick } from "../lib/i18n.ts";
import { useReachRead } from "../lib/access.ts";
import { fmtEventDate } from "../lib/format.ts";
import { allSample } from "../lib/guestList.ts";
import { linkClick, useTitle } from "../lib/router.ts";
import { Notice } from "../kit.tsx";
import { ErrorBox, Icon, isNotFound, PageLoading, Stars, StatusTag, useToast } from "../ui.tsx";
import { AddToEventSheet } from "./people/AddToEventSheet.tsx";
import { EditPersonSheet } from "./people/EditPersonSheet.tsx";
import { postOf, type HistoryItem, type PersonAnswer } from "./people/person.ts";
import { Avatar } from "./seating/bits.tsx";
import { PersonPhoto } from "./seating/PersonPhoto.tsx";

export function PersonPage({ id, role, narrowed = false }: { id: string; role: Role; narrowed?: boolean }) {
  const canEdit = canAsMember(role, narrowed, "people.edit");
  const qc = useQueryClient();
  const read = useReachRead<PersonAnswer>("person", [id], `/api/people/${id}`);
  const [open, setOpen] = useState<"edit" | "add" | null>(null);
  const toast = useToast();
  useTitle(read.data?.person.name ?? t.peopleTitle);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["person"] });
    void qc.invalidateQueries({ queryKey: ["people"] });
  };
  const changed = (text: string) => {
    setOpen(null);
    toast.show({ text });
    refresh();
  };

  if (read.isLoading) return <PageLoading />;
  const back = (
    <a className="backlink" href="/people" onClick={linkClick}>
      <Icon name="back" size={16} />
      {t.backToPeople}
    </a>
  );
  if (read.isError || !read.data)
    return (
      <main className="page">
        {back}
        {isNotFound(read.error) ? (
          <p className="empty">{t.pageUnavailable}</p>
        ) : (
          <ErrorBox what={t.loadWhat.person} onRetry={() => read.refetch()} />
        )}
      </main>
    );

  const { person: p, history, counts, photo } = read.data;
  const today = riyadhToday();
  const oldLinks = history.filter((h) => h.oldLink);
  return (
    <main className="page">
      {back}
      <div className="profile">
        {can(role, "photo.read") ? (
          <PersonPhoto
            personId={p.id}
            name={p.name}
            photoUrl={photo?.url ?? null}
            canManage={can(role, "photo.manage")}
            onChanged={changed}
          />
        ) : (
          <Avatar name={p.name} size={72} />
        )}
        <div className="profile-who">
          {p.honorific && <span className="pos">{p.honorific}</span>}
          <h1>{p.name}</h1>
          <span className="pos">{postOf(p)}</span>
          <Stars n={p.stars} />
        </div>
      </div>
      {p.doNotMessage && <Notice tone="warn">{t.doNotMessage}</Notice>}
      {can(role, "invite.send") && oldLinks.length > 0 && (
        <Notice tone="warn">
          {t.oldLinkWhy}
          {oldLinks.map((h) => (
            <div key={h.eventId}>
              <a className="link" href={`/e/${h.eventId}?guest=${h.guestId}`} onClick={linkClick}>
                {t.oldLinkOpenGuest(pick(h.eventName, h.eventNameEn))}
              </a>
            </div>
          ))}
        </Notice>
      )}
      <div className="row-actions">
        {can(role, "guest.add") && (
          <button type="button" className="btn primary" onClick={() => setOpen("add")}>
            <Icon name="plus" />
            {t.addToEvent}
          </button>
        )}
        {canEdit && (
          <button type="button" className="btn" onClick={() => setOpen("edit")}>
            {t.editPerson}
          </button>
        )}
      </div>
      <div className="contactline">
        {[p.phone, p.phone2].map(
          (phone) =>
            phone && (
              <a key={phone} href={`tel:${phone}`}>
                <Icon name="phone" size={16} />
                <bdi>{phone}</bdi>
              </a>
            ),
        )}
        {p.email && (
          <a href={`mailto:${p.email}`}>
            <Icon name="mail" size={16} />
            <bdi>{p.email}</bdi>
          </a>
        )}
      </div>
      {p.notes && (
        <p className="person-notes">
          <b>{t.personNotes}</b>
          {p.notes}
        </p>
      )}

      <h2 className="section-title">{t.historyTitle}</h2>
      <div className="statline">
        <div>
          <span>{t.statInvited}</span> <b>{counts.invited}</b>
        </div>
        <div>
          <span>{t.statConfirmed}</span> <b>{counts.confirmed}</b>
        </div>
        <div>
          <span>{t.statDeclined}</span> <b>{counts.declined}</b>
        </div>
        <div title={counts.attended === null ? t.attendedWhy : undefined}>
          <span>{t.statAttended}</span> {counts.attended === null ? <b className="word">{t.attendedNone}</b> : <b>{counts.attended}</b>}
        </div>
      </div>
      {history.length === 0 ? (
        <p className="empty">{t.personNoInvitations}</p>
      ) : (
        <ul className="timeline">
          {history.map((h) => (
            <Invitation key={h.eventId} h={h} past={Boolean(h.startsOn && h.startsOn < today)} />
          ))}
        </ul>
      )}
      {allSample(history) && <p className="foot">{t.footFake}</p>}
      {open === "edit" && (
        <EditPersonSheet
          person={p}
          open={read.data.open}
          kept={read.data.kept}
          onClose={() => setOpen(null)}
          onSaved={changed}
          onStale={refresh}
        />
      )}
      {open === "add" && (
        <AddToEventSheet person={p} history={history} onClose={() => setOpen(null)} onAdded={(name) => changed(t.addedTo(name))} />
      )}
      {toast.node}
    </main>
  );
}

function Invitation({ h, past }: { h: HistoryItem; past: boolean }) {
  const over = isReadOnlyEvent(h.eventStatus) ? t.eventStatus[h.eventStatus] : past && t.pastEvent;
  return (
    <li>
      <i className={`st-${h.status}`} aria-hidden="true" />
      <div>
        <a href={`/e/${h.eventId}`} onClick={linkClick}>
          {pick(h.eventName, h.eventNameEn)}
        </a>
        <span className="meta">
          {h.startsOn && <span>{fmtEventDate(h.startsOn)}</span>}
          <span>{t.seatsN(h.seats)}</span>
          {h.typeName && (
            <span className="typetag" style={{ "--c": h.typeColor ?? undefined } as CSSProperties}>
              <i />
              {pick(h.typeName, h.typeNameEn)}
            </span>
          )}
          {h.sessionName && <span>{h.sessionName}</span>}
          {over && <span className="kindtag">{over}</span>}
          {h.isSample && <span className="pill sample">{t.sampleTag}</span>}
        </span>
      </div>
      <StatusTag status={h.status} />
    </li>
  );
}
