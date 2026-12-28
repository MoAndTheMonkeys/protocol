import { useState, type MutableRefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DEFAULT_BRANDING,
  proposeSetup,
  ROLES,
  sameName,
  type Branding,
  type EventKindData,
  type Role,
  type SetupStep,
} from "@protocol/domain";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import type { Library, Me } from "../lib/data.ts";
import { listSep, pick, typeName } from "../lib/i18n.ts";
import { typedText } from "../lib/seating.ts";
import { detailLabel } from "../details.tsx";
import { CopyLink, Notice } from "../kit.tsx";
import { Icon } from "../ui.tsx";
import { BrandFields, brandError } from "./settings/Brand.tsx";

export type Saver = () => Promise<boolean>;
export type StepProps = {
  me: Me;
  lib: Library;
  saver: MutableRefObject<Saver | null>;
  fail: (msg: string | null) => void;
  onEvent?: (id: string) => void;
  onInvite?: (result: TeamInvitation) => void;
  busy?: boolean;
};

function StepLook({ me, saver, fail }: StepProps) {
  const qc = useQueryClient();
  const [b, setB] = useState<Branding>(() => ({
    ...me.branding,
    nameAr: me.branding.nameAr === DEFAULT_BRANDING.nameAr ? "" : me.branding.nameAr,
    nameEn: me.branding.nameEn === DEFAULT_BRANDING.nameEn ? "" : me.branding.nameEn,
  }));
  saver.current = async () => {
    const body = { ...b, nameAr: b.nameAr.trim() || DEFAULT_BRANDING.nameAr, assistantEnabled: Boolean(me.branding.assistantEnabled) };
    try {
      await api("/api/branding", { method: "PUT", body });
    } catch (e) {
      if (!(e instanceof ApiError && e.code.startsWith("logo_"))) throw e;
      fail(brandError(e));
      return false;
    }
    await qc.invalidateQueries({ queryKey: ["me"] });
    return true;
  };
  return <BrandFields b={b} onChange={setB} onRefused={fail} />;
}

type MemberList = { members: { id: string; userId: string }[]; invitations: { expiresAt: string }[] };
export const useMembers = (enabled = true) => useQuery({ queryKey: ["members"], queryFn: () => api<MemberList>("/api/members"), enabled });

export function teamCounts(list: MemberList | undefined, self: string | undefined) {
  return list
    ? {
        members: list.members.filter((m) => m.userId !== self).length,
        pending: list.invitations.filter((i) => Date.parse(i.expiresAt) > Date.now()).length,
      }
    : null;
}

type TeamInviteResult = { link: string; mailed?: "sent" | "skipped" | "failed" };
export type TeamInvitation = TeamInviteResult & { email: string };

export function TeamInvitationResults({ invitations }: { invitations: TeamInvitation[] }) {
  if (!invitations.length) return null;
  return (
    <section className="team-invites">
      <h2 className="section-title">{t.teamInvitesTitle}</h2>
      {invitations.map(({ email, mailed, link }) =>
        mailed === "sent" ? (
          <Notice key={email} tone="ok">
            {t.teamMailSent(email)}
          </Notice>
        ) : (
          <Notice key={email} tone="info">
            <b dir="ltr">{email}</b>
            <div>{mailed === "failed" ? t.inviteMailFailed : t.teamShareLink}</div>
            <CopyLink link={link} label={t.teamInviteLink(email)} />
          </Notice>
        ),
      )}
    </section>
  );
}

type TeamRow = { email: string; role: Role };
const BLANK_ROW: TeamRow = { email: "", role: "coordinator" };

export function StepTeam({ me, saver, fail, onInvite, busy }: StepProps) {
  const qc = useQueryClient();
  const members = useMembers();
  const [rows, setRows] = useState([BLANK_ROW]);
  const change = (i: number, part: Partial<TeamRow>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...part } : x)));
  saver.current = async () => {
    const failed: TeamRow[] = [];
    for (const r of rows.filter((x) => x.email.trim())) {
      try {
        const email = r.email.trim().toLowerCase();
        const result = await api<TeamInviteResult>("/api/invitations", { method: "POST", body: { email, role: r.role } });
        onInvite?.({ email, ...result });
      } catch {
        failed.push(r);
      }
    }
    setRows(failed.length ? failed : [BLANK_ROW]);
    await qc.invalidateQueries({ queryKey: ["members"] });
    if (failed.length) fail(t.inviteFailedFor(failed.map((f) => f.email).join(listSep)));
    return failed.length === 0;
  };
  const others = teamCounts(members.data, me.user?.id)?.members ?? 0;
  return (
    <>
      {others > 0 && <p className="sub">{t.teamAlready(others)}</p>}
      <div className="team-rows">
        {rows.map((m, i) => (
          <div key={i} className="team-row">
            <input
              className="input"
              dir="ltr"
              type="email"
              placeholder="name@example.com"
              value={m.email}
              aria-label={t.email}
              disabled={busy}
              onChange={(e) => change(i, { email: e.target.value })}
            />
            <select
              className="input"
              value={m.role}
              aria-label={t.inviteRole}
              disabled={busy}
              onChange={(e) => change(i, { role: e.target.value as Role })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t.role[r]}
                </option>
              ))}
            </select>
            {rows.length > 1 && (
              <button
                type="button"
                className="iconbtn"
                aria-label={t.remove}
                disabled={busy}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                <Icon name="x" />
              </button>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="btn small" disabled={busy} onClick={() => setRows([...rows, BLANK_ROW])}>
        <Icon name="plus" />
        {t.addPerson}
      </button>
      <p className="sub">{t.teamHint}</p>
    </>
  );
}

const readyFor = (kind: EventKindData | undefined, lib: Library) =>
  proposeSetup(kind ? [kind] : [], { ...lib, categories: lib.categories.filter((c) => !c.archived) });

export function KindBrings({ kind, lib }: { kind: EventKindData | undefined; lib: Library }) {
  const p = readyFor(kind, lib);
  const row = (label: string, items: { name: string; color?: string }[]) =>
    items.length > 0 && (
      <div>
        <dt>{label}</dt>
        <dd>
          {items.map((x) => (
            <span key={x.name} className="brings" style={x.color ? ({ "--c": x.color } as React.CSSProperties) : undefined}>
              {x.color && <i />}
              <bdi>{x.name}</bdi>
            </span>
          ))}
        </dd>
      </div>
    );
  return (
    <section className="kindbrings" aria-label={t.kindBrings}>
      <h2>{t.kindBrings}</h2>
      <dl>
        {row(
          t.kindSessions,
          p.sessions.map((name) => ({ name: typedText(name) })),
        )}
        {row(
          t.guestTypes,
          p.categories.map((c) => ({ name: typeName(c), color: c.color })),
        )}
        {row(
          t.guestDetails,
          p.details.map((d) => ({ name: detailLabel(d.template ?? lib.details.find((x) => x.id === d.id) ?? { ...d, labelEn: null }) })),
        )}
      </dl>
    </section>
  );
}

const OWN_KIND = "own";

function StepEvent({ lib, saver, fail, onEvent }: StepProps) {
  const qc = useQueryClient();
  const kinds = lib.kinds.filter((k) => !k.archived);
  const [f, setF] = useState({ kind: kinds[0]?.id ?? OWN_KIND, ownKind: "", name: "", date: "", venue: "" });
  const kind = kinds.find((k) => k.id === f.kind);
  const kindId = async () => {
    const nameAr = f.ownKind.trim();
    const known = kind ?? kinds.find((k) => sameName(k.nameAr, nameAr));
    if (known || !nameAr) return known?.id ?? null;
    const made = await api<{ kind: EventKindData }>("/api/library/kinds", { method: "POST", body: { nameAr } });
    await qc.invalidateQueries({ queryKey: ["library"] });
    return made.kind.id;
  };
  saver.current = async () => {
    if (!f.name.trim()) {
      fail(t.nameRequired);
      return false;
    }
    const p = readyFor(kind, lib);
    const r = await api<{ id: string }>("/api/events", {
      method: "POST",
      body: {
        nameAr: f.name,
        startsOn: f.date || null,
        venue: f.venue,
        kindId: await kindId(),
        sessions: p.sessions,
        categories: p.categories.map((c) => (c.id ? { id: c.id } : { name: c.name, color: c.color })),
        details: p.details.map((d) => d.id ?? { key: d.key }),
      },
    });
    await Promise.all([qc.invalidateQueries({ queryKey: ["events"] }), qc.invalidateQueries({ queryKey: ["library"] })]);
    onEvent?.(r.id);
    return true;
  };
  return (
    <>
      <label className="field">
        <span>{t.eventName}</span>
        <input className="input" placeholder={t.eventNamePh} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </label>
      <div className="grid2">
        <label className="field">
          <span>
            {t.eventDate} ({t.optional})
          </span>
          <input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </label>
        <label className="field">
          <span>
            {t.venue} ({t.optional})
          </span>
          <input className="input" value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span>{t.eventKind}</span>
        <div className="kindpick" role="group" aria-label={t.eventKind}>
          {kinds.map((k) => (
            <button key={k.id} type="button" className="kind" aria-pressed={f.kind === k.id} onClick={() => setF({ ...f, kind: k.id })}>
              {pick(k.nameAr, k.nameEn)}
            </button>
          ))}
          <button type="button" className="kind" aria-pressed={f.kind === OWN_KIND} onClick={() => setF({ ...f, kind: OWN_KIND })}>
            {t.ownKind}
          </button>
        </div>
        {f.kind === OWN_KIND && (
          <input
            className="input"
            placeholder={t.newKindPh}
            aria-label={t.newKind}
            value={f.ownKind}
            onChange={(e) => setF({ ...f, ownKind: e.target.value })}
          />
        )}
      </div>
      <KindBrings kind={kind} lib={lib} />
    </>
  );
}

export const STEP_BODIES: Record<SetupStep, (p: StepProps) => React.ReactNode> = {
  look: (p) => <StepLook {...p} />,
  team: (p) => <StepTeam {...p} />,
  event: (p) => <StepEvent {...p} />,
};

export function stepSummary(step: SetupStep, me: Me, team: ReturnType<typeof teamCounts>, events: number): string {
  if (step === "team") return team ? t.summaryTeam(team.members, team.pending) : t.teamCountUnavailable;
  if (step === "event") return t.summaryEvent(events);
  return me.branding.nameAr === DEFAULT_BRANDING.nameAr && !me.branding.logo
    ? t.summaryNotSet
    : t.summaryLook(pick(me.branding.nameAr, me.branding.nameEn), Boolean(me.branding.logo));
}
