import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { canPlatform, isRole } from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { authClient } from "../lib/auth-client.ts";
import { DEFAULT_LOGO } from "../lib/brand.ts";
import type { Me } from "../lib/data.ts";
import { fmtDateTime } from "../lib/format.ts";
import { linkClick, match, navigate, useTitle } from "../lib/router.ts";
import { useConsoleMe, useConsoleOrgs, useInbox, useInboxUnread, useThread, type ConsoleOrg, type SupportMessage } from "../lib/support.ts";
import { CopyLink, Notice, PageHead, useAction } from "../kit.tsx";
import { ErrorBox, Icon, LangSwitch, Loading, Sheet } from "../ui.tsx";
import { isEn, pick } from "../lib/i18n.ts";
import { typedText } from "../lib/seating.ts";
import { ChatMessage } from "./ChatMessage.tsx";
import { ConsoleWhatsapp } from "./ConsoleWhatsapp.tsx";

export function Console({ me, path }: { me: Me; path: string }) {
  const cme = useConsoleMe();
  const qc = useQueryClient();
  const role = cme.data?.platform ?? me.platform ?? null;
  const owner = canPlatform(role, "org.list");
  const inbox = canPlatform(role, "support.inbox");
  const waOwner = canPlatform(role, "whatsapp.platform");
  const unread = useInboxUnread(inbox);
  const thread = match("/console/support/:id", path);
  const tab =
    path.startsWith("/console/whatsapp") && waOwner ? "whatsapp" : path.startsWith("/console/support") || !owner ? "support" : "orgs";

  useEffect(() => {
    if (path === "/console" || path === "/console/") navigate(owner ? "/console/orgs" : "/console/support", { replace: true });
  }, [path, owner]);

  return (
    <>
      <header className="topbar noprint">
        <span className="brand">
          <img className="mark" src={DEFAULT_LOGO} alt="" />
          <b>{t.consoleTitle}</b>
        </span>
        {me.org && (
          <a className="btn small outline" href="/" onClick={linkClick}>
            {t.consoleBackToApp}
          </a>
        )}
        <LangSwitch className="btn small" />
        <button
          type="button"
          className="iconbtn"
          aria-label={t.signOut}
          onClick={async () => {
            await authClient.signOut();
            qc.clear();
            window.location.assign("/");
          }}
        >
          <Icon name="logout" />
        </button>
      </header>
      <main className="page">
        {cme.isError && <ErrorBox onRetry={() => cme.refetch()} />}
        <nav className="seg" aria-label={t.consoleTitle}>
          {owner && (
            <a href="/console/orgs" onClick={linkClick} aria-current={tab === "orgs" ? "page" : undefined}>
              <Icon name="building" size={18} />
              {t.consoleOrgs}
            </a>
          )}
          {waOwner && (
            <a href="/console/whatsapp" onClick={linkClick} aria-current={tab === "whatsapp" ? "page" : undefined}>
              <Icon name="whatsapp" size={18} />
              {t.pwTab}
            </a>
          )}
          {inbox && (
            <a href="/console/support" onClick={linkClick} aria-current={tab === "support" ? "page" : undefined}>
              <Icon name="inbox" size={18} />
              {t.consoleInbox}
              {unread.data ? <b className="count">{unread.data}</b> : null}
            </a>
          )}
        </nav>
        {tab === "orgs" && owner && <Orgs />}
        {tab === "whatsapp" && waOwner && <ConsoleWhatsapp />}
        {tab === "support" && inbox && (thread ? <Thread id={thread.id!} myName={cme.data?.user.firstName ?? ""} /> : <Inbox />)}
      </main>
    </>
  );
}

const orgError = (e: unknown) => (e instanceof ApiError ? (t.orgErrors[e.code] ?? t.errorGeneric) : t.errorGeneric);

type Invited = { name?: string; email: string; inviteLink: string; mailed: string };

const InvitedAdmin = ({ name, email, inviteLink, mailed }: Invited) => (
  <Notice tone="ok">
    {name && `${t.orgCreated(name)} `}
    {mailed === "sent" ? t.orgInviteMailed(email) : t.orgInviteNotMailed}
    <CopyLink link={inviteLink} label={t.copy} />
  </Notice>
);

const AdminEmail = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <label className="field">
    <span>{t.orgAdminEmail}</span>
    <input className="input" type="email" dir="ltr" value={value} onChange={(e) => onChange(e.target.value)} required autoComplete="off" />
    <small>{t.orgAdminHint}</small>
  </label>
);

function NewOrg({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const act = useAction(orgError);
  const [f, setF] = useState({ nameAr: "", nameEn: "", adminEmail: "" });
  const [made, setMade] = useState<Invited | null>(null);
  const create = async () => {
    const r = await api<{ inviteLink: string; mailed: string }>("/api/console/orgs", { method: "POST", body: f });
    setMade({ ...r, name: typedText(pick(f.nameAr, f.nameEn.trim())), email: f.adminEmail });
    await qc.invalidateQueries({ queryKey: ["console-orgs"] });
  };
  return (
    <Sheet title={t.orgNew} onClose={() => !act.busy && onClose()}>
      {made ? (
        <InvitedAdmin {...made} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act.run(create);
          }}
        >
          <div className="grid2">
            <label className="field">
              <span>{t.newOrgNameAr}</span>
              <input className="input" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} required maxLength={120} />
            </label>
            <label className="field">
              <span>
                {t.newOrgNameEn} ({t.optional})
              </span>
              <input
                className="input"
                dir="ltr"
                value={f.nameEn}
                onChange={(e) => setF({ ...f, nameEn: e.target.value })}
                maxLength={120}
              />
            </label>
          </div>
          <AdminEmail value={f.adminEmail} onChange={(adminEmail) => setF({ ...f, adminEmail })} />
          <p className="sub">{t.orgSampleHint}</p>
          {act.error && <Notice tone="err">{act.error}</Notice>}
          <div className="row-actions">
            <button className="btn primary" disabled={act.busy}>
              {t.orgCreate}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

function Orgs() {
  useTitle(`${t.consoleOrgs} · ${t.consoleTitle}`);
  const orgs = useConsoleOrgs(true);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead
        title={t.consoleOrgs}
        parts={[t.consolePrivacy]}
        actions={
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            {t.orgNew}
          </button>
        }
      />
      {orgs.isLoading && <Loading />}
      {orgs.isError && <ErrorBox onRetry={() => orgs.refetch()} />}
      {orgs.data?.length === 0 && <p className="empty">{t.orgNone}</p>}
      <div className="events">
        {orgs.data?.map((o) => (
          <OrgCard key={o.id} o={o} />
        ))}
      </div>
      {adding && <NewOrg onClose={() => setAdding(false)} />}
    </>
  );
}

function OrgCard({ o }: { o: ConsoleOrg }) {
  const stats: [string, ReactNode][] = [
    [t.orgMembers, o.members],
    [
      t.orgEvents,
      <>
        {o.events}
        {o.sampleEvents > 0 && (
          <small>
            {" "}
            + {o.sampleEvents} {t.orgSampleEvents}
          </small>
        )}
      </>,
    ],
    [t.orgPending, o.pendingInvites],
    [t.orgLastActivity, o.lastActivityAt ? fmtDateTime(o.lastActivityAt) : t.orgNoActivity],
  ];
  return (
    <article className="eventcard orgcard">
      <div className="orghead">
        <b>{pick(o.nameAr, o.nameEn)}</b>
        <span className={`pill health-${o.health}`}>{t.orgHealth[o.health]}</span>
      </div>
      {o.nameEn && (
        <div className="meta" dir={isEn ? "rtl" : "ltr"}>
          {isEn ? o.nameAr : o.nameEn}
        </div>
      )}
      <dl className="stats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={label === t.orgLastActivity ? "when" : undefined}>{value}</dd>
          </div>
        ))}
      </dl>
      {o.members === 0 && <Reinvite orgId={o.id} />}
    </article>
  );
}

function Reinvite({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const act = useAction(orgError);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [made, setMade] = useState<Invited | null>(null);
  if (!open)
    return (
      <button type="button" className="link" onClick={() => setOpen(true)}>
        {t.orgReinvite}
      </button>
    );
  const invite = async () => {
    const r = await api<{ inviteLink: string; mailed: string }>(`/api/console/orgs/${orgId}/invitations`, {
      method: "POST",
      body: { adminEmail: email },
    });
    setMade({ ...r, email });
    setEmail("");
    await qc.invalidateQueries({ queryKey: ["console-orgs"] });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void act.run(invite);
      }}
    >
      <AdminEmail value={email} onChange={setEmail} />
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button className="btn small primary" disabled={act.busy}>
          {t.orgReinviteSend}
        </button>
      </div>
      {made && <InvitedAdmin {...made} />}
    </form>
  );
}

function Inbox() {
  useTitle(`${t.consoleInbox} · ${t.consoleTitle}`);
  const threads = useInbox(true);
  return (
    <>
      <PageHead title={t.consoleInbox} parts={[t.staffNoGuestData]} />
      {threads.isLoading && <Loading />}
      {threads.isError && <ErrorBox onRetry={() => threads.refetch()} />}
      {threads.data?.length === 0 && <p className="empty">{t.inboxEmpty}</p>}
      <ul className="inbox">
        {threads.data?.map((x) => (
          <li key={x.id}>
            <a href={`/console/support/${x.id}`} onClick={linkClick} className={x.unread ? "unread" : undefined}>
              <span className="top">
                <b>{x.orgName}</b>
                <time>{fmtDateTime(x.updatedAt)}</time>
              </span>
              <span className="who">{x.userName}</span>
              <span className="preview">
                {x.lastFrom === "staff" ? `${t.inboxYouReplied}: ` : ""}
                {x.preview}
              </span>
              {x.unread > 0 && <span className="pill new">{t.inboxNew(x.unread)}</span>}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

function Thread({ id, myName }: { id: string; myName: string }) {
  const q = useThread(id);
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const act = useAction(() => t.supportFailed);
  const end = useRef<HTMLDivElement>(null);
  const data = q.data;
  useTitle(`${data?.thread.orgName ?? t.consoleInbox} · ${t.consoleTitle}`);
  const count = data?.messages.length ?? 0;
  const lastUserAt = data?.messages.filter((m) => m.sender === "user").at(-1)?.createdAt ?? 0;

  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end" });
  }, [count]);
  useEffect(() => {
    if (!lastUserAt) return;
    void api(`/api/console/support/threads/${id}/read`, { method: "POST", body: { upTo: lastUserAt } })
      .then(() => {
        void qc.invalidateQueries({ queryKey: ["console-unread"] });
        void qc.invalidateQueries({ queryKey: ["console-inbox"] });
      })
      .catch(() => null);
  }, [id, lastUserAt, qc]);

  const reply = async () => {
    const r = await api<{ message: SupportMessage }>(`/api/console/support/threads/${id}/messages`, {
      method: "POST",
      body: { body: text },
    });
    qc.setQueryData<typeof data>(["console-thread", id], (d) => (d ? { ...d, messages: [...d.messages, r.message] } : d));
    setText("");
    void qc.invalidateQueries({ queryKey: ["console-inbox"] });
  };

  return (
    <>
      <a className="backlink" href="/console/support" onClick={linkClick}>
        <Icon name="back" size={18} />
        {t.threadBack}
      </a>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorBox onRetry={() => q.refetch()} />}
      {data && (
        <>
          <PageHead
            title={data.thread.orgName}
            parts={[data.thread.userName, isRole(data.thread.role) ? t.role[data.thread.role] : null, t.staffNoGuestData].filter(Boolean)}
          />
          <div className="convo">
            {data.earlier && <div className="msg system">{t.supportEarlierNotShown}</div>}
            {data.messages.map((m) => {
              const staff = m.sender === "staff";
              return (
                <ChatMessage
                  key={m.id}
                  message={m}
                  mine={staff}
                  from={staff ? t.supportFromTeam(m.authorName) : data.thread.userName}
                  picture={`/api/console/support/messages/${m.id}/screenshot`}
                  opensPicture
                  readAt={data.thread.userReadAt}
                  context={staff ? undefined : [m.page, m.appVersion].filter(Boolean).join(" · ")}
                />
              );
            })}
            <div ref={end} />
          </div>
          <form
            className="reply"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void act.run(reply);
            }}
          >
            <label className="field">
              <span>{t.replyPlaceholder}</span>
              <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
              {myName && <small>{t.replyAs(myName)}</small>}
            </label>
            {act.error && <Notice tone="err">{act.error}</Notice>}
            <div className="row-actions">
              <button className="btn primary" disabled={act.busy || !text.trim()}>
                {t.replySend}
              </button>
            </div>
          </form>
        </>
      )}
    </>
  );
}
