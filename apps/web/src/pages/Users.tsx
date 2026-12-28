import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { canBeNarrowed, isReadOnlyEvent, ROLES, type EventSummary, type Role } from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { useEvents, type Me } from "../lib/data.ts";
import { fmtEventDate } from "../lib/format.ts";
import { pick } from "../lib/i18n.ts";
import { useTitle } from "../lib/router.ts";
import { ConfirmSheet, CopyLink, Notice, PageHead, useAction } from "../kit.tsx";
import { ErrorBox, Icon, Loading, Sheet, useToast } from "../ui.tsx";
import "../styles-users.css";

type Access = "all" | string[];
type Member = { id: string; role: Role; userId: string; name: string; email: string; events: Access };
type Invitation = { id: string; email: string; role: Role; status: string; expiresAt: string; events: Access };
type Members = { members: Member[]; invitations: Invitation[] };
type Reads = { events: EventSummary[] | undefined; reload: () => Promise<unknown>; say: (text: string) => void };

function accessLabel(access: Access, events: EventSummary[] | undefined): string {
  if (access === "all") return t.eventsAccessAll;
  const live = events ? access.filter((id) => events.some((e) => e.id === id)).length : access.length;
  return live === 0 ? t.eventsAccessNone : t.eventsN(live);
}

function EventAccessPicker({
  role,
  value,
  onChange,
  events,
}: {
  role: Role;
  value: Access;
  onChange: (v: Access) => void;
  events: EventSummary[];
}) {
  const some = value !== "all";
  const ticked = new Set(some ? value : []);
  const toggle = (id: string) => onChange(ticked.has(id) ? [...ticked].filter((x) => x !== id) : [...ticked, id]);
  return (
    <div className="access">
      <div className="seg" role="group" aria-label={t.eventsAccess}>
        <button type="button" aria-pressed={!some} onClick={() => onChange("all")}>
          {t.eventsAccessAll}
        </button>
        <button type="button" aria-pressed={some} onClick={() => onChange(some ? value : [])}>
          {t.eventsAccessSome}
        </button>
      </div>
      <p className="hint">
        {some ? t.eventsAccessSomeHint : t.eventsAccessAllHint}
        {some && role === "manager" && <> {t.eventsAccessCreatorHint}</>}
      </p>
      {some && (
        <>
          {events.length === 0 && <p className="empty">{t.eventsEmpty}</p>}
          <fieldset className="access-list">
            <legend className="sr-only">{t.eventsAccessPick}</legend>
            {events.map((e) => (
              <label key={e.id} className="check">
                <input type="checkbox" checked={ticked.has(e.id)} onChange={() => toggle(e.id)} />
                <span>
                  <b>{pick(e.nameAr, e.nameEn)}</b>
                  {e.isSample && <span className="pill sample">{t.sampleTag}</span>}
                  {isReadOnlyEvent(e.status) && <span className={`pill ${e.status}`}>{t.eventStatus[e.status]}</span>}
                  {e.startsOn && <small>{fmtEventDate(e.startsOn)}</small>}
                </span>
              </label>
            ))}
          </fieldset>
          {ticked.size === 0 && events.length > 0 && <Notice tone="warn">{t.eventsAccessEmptyHint}</Notice>}
        </>
      )}
    </div>
  );
}

const RoleOptions = () =>
  ROLES.map((r) => (
    <option key={r} value={r}>
      {t.role[r]}
    </option>
  ));

function InviteSheet({ events, reload, onClose }: Omit<Reads, "say"> & { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("coordinator");
  const [access, setAccess] = useState<Access>("all");
  const [made, setMade] = useState<{ link: string; to: string; mailed?: "sent" | "skipped" | "failed" } | null>(null);
  const act = useAction((e) => {
    if (!(e instanceof ApiError)) return t.errorGeneric;
    if (e.code === "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION") return t.inviteAlreadyMember;
    return e.code.startsWith("event") ? t.eventsAccessFailed : t.errorGeneric;
  });
  const invite = async () => {
    const narrowed = canBeNarrowed(role) && access !== "all";
    const body = { email, role, ...(narrowed ? { events: access } : {}) };
    setMade({
      to: email,
      ...(await api<{ link: string; mailed?: "sent" | "skipped" | "failed" }>("/api/invitations", { method: "POST", body })),
    });
    await reload();
  };
  if (made)
    return (
      <Sheet title={t.invite} onClose={onClose}>
        <Notice tone="ok">
          {made.mailed === "sent" ? t.inviteMailed(made.to) : made.mailed === "failed" ? t.inviteMailFailed : t.inviteLinkReady}
          <CopyLink link={made.link} label={t.inviteLink} />
        </Notice>
        <div className="row-actions">
          <button type="button" className="btn primary" onClick={onClose}>
            {t.done}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setMade(null);
              setEmail("");
              setAccess("all");
            }}
          >
            {t.inviteAnother}
          </button>
        </div>
      </Sheet>
    );
  return (
    <Sheet title={t.invite} onClose={() => !act.busy && onClose()}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act.run(invite);
        }}
      >
        <div className="grid2">
          <label className="field">
            <span>{t.inviteEmail}</span>
            <input
              className="input"
              type="email"
              dir="ltr"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>{t.inviteRole}</span>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <RoleOptions />
            </select>
          </label>
        </div>
        <div className="field">
          <span>{t.eventsAccess}</span>
          {canBeNarrowed(role) ? (
            <EventAccessPicker role={role} value={access} onChange={setAccess} events={events ?? []} />
          ) : (
            <p className="hint">{t.eventsAccessAdmin}</p>
          )}
        </div>
        {act.error && <Notice tone="err">{act.error}</Notice>}
        <div className="row-actions">
          <button className="btn primary" disabled={act.busy}>
            {t.inviteCreate}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function AccessSheet({ member, events, reload, say, onClose }: Reads & { member: Member; onClose: () => void }) {
  const [access, setAccess] = useState(member.events);
  const act = useAction(() => t.eventsAccessFailed);
  const save = async () => {
    await api(`/api/members/${member.id}/events`, { method: "PUT", body: { events: access } });
    say(t.eventsAccessSaved);
    onClose();
    await reload();
  };
  return (
    <ConfirmSheet title={t.eventsAccessTitle(member.name)} confirm={t.save} act={act} onConfirm={save} onClose={onClose}>
      <EventAccessPicker role={member.role} value={access} onChange={setAccess} events={events ?? []} />
    </ConfirmSheet>
  );
}

function RemoveSheet({ member, reload, say, onClose }: Omit<Reads, "events"> & { member: Member; onClose: () => void }) {
  const act = useAction(() => t.removeMemberFailed);
  const remove = async () => {
    await api(`/api/members/${member.id}`, { method: "DELETE" });
    say(t.memberRemoved(member.name));
    onClose();
    await reload();
  };
  return (
    <ConfirmSheet
      title={t.removeMemberTitle}
      text={t.removeMemberWarning(member.name, member.email)}
      confirm={t.remove}
      danger
      act={act}
      onConfirm={remove}
      onClose={onClose}
    />
  );
}

function MemberRow({ member: m, self, events, reload, say }: Reads & { member: Member; self: boolean }) {
  const [sheet, setSheet] = useState<"access" | "remove" | null>(null);
  const close = () => setSheet(null);
  const changeRole = async (role: string) => {
    const saved = await api(`/api/members/${m.id}`, { method: "PATCH", body: { role } }).then(
      () => true,
      () => false,
    );
    say(saved ? t.roleChanged : t.errorGeneric);
    await reload();
  };
  const reach = accessLabel(m.events, events);
  return (
    <tr role="row">
      <td role="cell" className="member-name">
        <b>{m.name}</b>
        {self && <> ({t.you})</>}
        <bdi dir="ltr">{m.email}</bdi>
      </td>
      <td role="cell">
        {self ? (
          t.role[m.role]
        ) : (
          <select className="input role-select" value={m.role} aria-label={t.changeRole} onChange={(e) => void changeRole(e.target.value)}>
            <RoleOptions />
          </select>
        )}
      </td>
      <td role="cell">
        {canBeNarrowed(m.role) && !self ? (
          <button
            type="button"
            className={`btn small access-btn${m.events === "all" ? "" : " narrowed"}`}
            aria-label={`${t.eventsAccessChange(m.name)}: ${reach}`}
            onClick={() => setSheet("access")}
          >
            {reach}
          </button>
        ) : (
          <span className="muted">{t.eventsAccessAll}</span>
        )}
      </td>
      <td role="cell" className="member-action">
        {!self && (
          <button type="button" className="iconbtn danger" aria-label={t.removeMember(m.name)} onClick={() => setSheet("remove")}>
            <Icon name="trash" />
          </button>
        )}
        {sheet === "access" && <AccessSheet member={m} events={events} reload={reload} say={say} onClose={close} />}
        {sheet === "remove" && <RemoveSheet member={m} reload={reload} say={say} onClose={close} />}
      </td>
    </tr>
  );
}

function PendingRow({ invite, events, reload, say }: Reads & { invite: Invitation }) {
  const act = useAction(() => t.inviteCancelFailed);
  const cancel = () =>
    void act.run(async () => {
      await api(`/api/invitations/${invite.id}`, { method: "DELETE" });
      await reload();
    });
  const copy = () =>
    navigator.clipboard.writeText(`${location.origin}/invite/${invite.id}`).then(
      () => say(t.copied),
      () => say(t.copyFailed),
    );
  return (
    <tr role="row">
      <td role="cell" className="member-name">
        <bdi dir="ltr">{invite.email}</bdi>
      </td>
      <td role="cell">{t.role[invite.role]}</td>
      <td role="cell">
        <span className={invite.events === "all" ? "muted" : "pill narrowed"}>{accessLabel(invite.events, events)}</span>
      </td>
      <td role="cell" className="member-action">
        <div className="invitation-actions">
          <button type="button" className="btn small" onClick={() => void copy()}>
            <Icon name="copy" size={16} />
            {t.inviteLink}
          </button>
          <button type="button" className="btn small danger" disabled={act.busy} onClick={cancel}>
            {t.cancel}
          </button>
        </div>
        {act.error && (
          <Notice tone="err">
            {act.error}{" "}
            <button type="button" className="link" onClick={cancel}>
              {t.retry}
            </button>
          </Notice>
        )}
      </td>
    </tr>
  );
}

function PeopleTable({ label, who, children }: { label: string; who: string; children: React.ReactNode }) {
  return (
    <div className="tablewrap members-table">
      <table className="data" role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              {who}
            </th>
            <th scope="col" role="columnheader">
              {t.inviteRole}
            </th>
            <th scope="col" role="columnheader">
              {t.eventsAccess}
            </th>
            <th scope="col" role="columnheader">
              <span className="sr-only">{t.moreActions}</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    </div>
  );
}

export function Users({ me }: { me: Me }) {
  const { label, changes } = t.settingsPlace.users;
  useTitle(label);
  const toast = useToast();
  const list = useQuery({ queryKey: ["members"], queryFn: () => api<Members>("/api/members") });
  const events = useEvents();
  const [inviting, setInviting] = useState(false);
  const reads: Reads = { events: events.data, reload: () => list.refetch(), say: (text) => toast.show({ text }) };
  return (
    <main className="page">
      <PageHead
        title={label}
        parts={[changes]}
        actions={
          <button type="button" className="btn primary" onClick={() => setInviting(true)}>
            <Icon name="plus" />
            {t.invite}
          </button>
        }
      />
      {list.isLoading && <Loading />}
      {list.isError && <ErrorBox what={t.loadWhat.team} onRetry={() => list.refetch()} />}
      {list.data && (
        <PeopleTable label={label} who={t.name}>
          {list.data.members.map((m) => (
            <MemberRow key={m.id} member={m} self={m.userId === me.user?.id} {...reads} />
          ))}
        </PeopleTable>
      )}
      {list.data && list.data.invitations.length > 0 && (
        <>
          <h2 className="section-title">{t.pending}</h2>
          <PeopleTable label={t.pending} who={t.email}>
            {list.data.invitations.map((i) => (
              <PendingRow key={i.id} invite={i} {...reads} />
            ))}
          </PeopleTable>
        </>
      )}
      {inviting && <InviteSheet events={events.data} reload={reads.reload} onClose={() => setInviting(false)} />}
      {toast.node}
    </main>
  );
}
