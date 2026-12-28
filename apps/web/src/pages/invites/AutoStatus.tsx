import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { AutoOrgSettings } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import { isEn } from "../../lib/i18n.ts";
import type { AutoCardData } from "../../lib/invites.ts";
import { HOUR } from "../../lib/format.ts";
import { Notice, useAction } from "../../kit.tsx";
import { NumField, Switch } from "./AutoRules.tsx";
import { autoErrorText } from "./useAutoRules.ts";

const LOG_ROWS = 40;

const riyadhFmt = new Intl.DateTimeFormat(isEn ? "en-GB-u-ca-gregory" : "ar-SA-u-nu-latn-ca-gregory", {
  timeZone: "Asia/Riyadh",
  weekday: "short",
  day: "numeric",
  month: "long",
  hour: HOUR,
  minute: "2-digit",
});
export const riyadhTime = (ms: number) => riyadhFmt.format(new Date(ms));

function stepLabel(step: string | null | undefined): string {
  const m = /^([dh])(\d+)$/.exec(step ?? "");
  if (!m) return "";
  return m[1] === "d" ? t.auStepDays(Number(m[2])) : t.auStepHours(Number(m[2]));
}
const ruleLabel = (rule: string | null, step?: string | null) =>
  [t.auRuleName[rule ?? ""] ?? rule ?? "", stepLabel(step)].filter(Boolean).join(" · ");

function Lines({ title, none, id, children }: { title: string; none: string; id: string; children: ReactNode[] }) {
  return (
    <section>
      <h3>{title}</h3>
      {children.length ? (
        <ul className="aulines" data-testid={id}>
          {children}
        </ul>
      ) : (
        <p className="sub">{none}</p>
      )}
    </section>
  );
}

function Line({ what, value }: { what: ReactNode; value?: ReactNode }) {
  return (
    <li>
      <span>{what}</span>
      {value !== undefined && <small>{value}</small>}
    </li>
  );
}

export function AutoStatus({ d }: { d: AutoCardData }) {
  const p = d.preview;
  const count = (rule: string, step: string, n: number) => (
    <>
      {ruleLabel(rule, step)}: <b>{t.auGuestsN(n)}</b>
    </>
  );
  const next = p
    ? [
        ...p.next.map((n) => <Line key={`n${n.rule}${n.step}`} what={count(n.rule, n.step, n.count)} value={t.auNextRun} />),
        ...(p.calls > 0 ? [<Line key="calls" what={t.auCallsNext(p.calls)} value={t.auNextRun} />] : []),
        ...p.upcoming.map((u) => <Line key={`u${u.rule}${u.step}`} what={count(u.rule, u.step, u.count)} value={riyadhTime(u.at)} />),
      ]
    : [];
  const today = Object.entries(d.today.byRule)
    .filter(([, n]) => n > 0)
    .map(([rule, n]) => <Line key={rule} what={ruleLabel(rule)} value={<b>{n}</b>} />);
  const held = p?.held.length
    ? [
        ...p.held.map((h) => <Line key={h.reason} what={t.auHeldReason[h.reason] ?? h.reason} value={t.auGuestsN(h.count)} />),
        ...(p.resumeAt ? [<Line key="resume" what={t.auResumeAt(riyadhTime(p.resumeAt))} />] : []),
      ]
    : [];
  const log = [
    ...d.log.messages.map((m) => ({
      at: m.at,
      node: (
        <li key={m.id}>
          <span>
            {m.guest || "?"}
            <small>
              {ruleLabel(m.rule, m.step)} · {t.channelName[m.channel] ?? m.channel}
            </small>
          </span>
          <span className={`ms ${m.state}`}>{(t.msgState as Record<string, string>)[m.state] ?? m.state}</span>
          <small>{riyadhTime(m.at)}</small>
        </li>
      ),
    })),
    ...d.log.calls.map((c) => ({
      at: c.at,
      node: (
        <li key={c.id}>
          <span>
            {c.guest || "?"}
            <small>{t.auCallReason[c.reason] ?? c.reason}</small>
          </span>
          <span className="flag">{t.auMarkedCall}</span>
          <small>{riyadhTime(c.at)}</small>
        </li>
      ),
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, LOG_ROWS)
    .map((x) => x.node);
  return (
    <>
      <div className="austatus">
        <Lines title={t.auNext} none={t.auNothingNext} id="au-next">
          {next}
        </Lines>
        <Lines title={t.auHeld} none={t.auHeldNone} id="au-held">
          {held}
        </Lines>
        <div>
          <Lines title={t.auToday} none={t.auTodayNone} id="au-today">
            {today}
          </Lines>
          <p className="hint">{t.auTodayOrg(d.today.org, d.org.dailyLimit)}</p>
        </div>
      </div>
      <Lines title={t.auLog} none={t.auLogEmpty} id="au-log">
        {log}
      </Lines>
    </>
  );
}

export function OrgSettings({
  eventId,
  org,
  canEdit,
  onToast,
}: {
  eventId: string;
  org: AutoOrgSettings;
  canEdit: boolean;
  onToast: (s: string) => void;
}) {
  const qc = useQueryClient();
  const [edited, setEdited] = useState<AutoOrgSettings | null>(null);
  const act = useAction(autoErrorText);
  const x = edited ?? org;
  const set = (patch: Partial<AutoOrgSettings>) => setEdited({ ...x, ...patch });
  const save = () =>
    act.run(async () => {
      await api("/api/auto/settings", { method: "PUT", body: x });
      await qc.invalidateQueries({ queryKey: ["auto", eventId] });
      setEdited(null);
      onToast(t.auOrgSaved);
    });
  const time = (label: string, key: "quietStart" | "quietEnd") => (
    <label>
      {label}{" "}
      <input className="input" type="time" dir="ltr" value={x[key]} disabled={!canEdit} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <details className="auorg">
      <summary>{t.auOrgTitle}</summary>
      <p className="hint">{t.auOrgHint}</p>
      <Switch pause title={t.auPauseAll} says={t.auPauseAllHint} on={x.paused} disabled={!canEdit} onChange={(paused) => set({ paused })} />
      <div className="field">
        <span>{t.auQuiet}</span>
        <div className="auquiet">
          {time(t.auQuietFrom, "quietStart")}
          {time(t.auQuietTo, "quietEnd")}
        </div>
        <small>{t.auQuietHint}</small>
      </div>
      <label className="field">
        <span>{t.auDailyLimit}</span>
        <NumField value={x.dailyLimit} disabled={!canEdit} onChange={(v) => set({ dailyLimit: v ?? 1 })} />
      </label>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      {canEdit && (
        <button type="button" className="btn" disabled={act.busy || !edited} onClick={() => void save()}>
          {t.auOrgSave}
        </button>
      )}
    </details>
  );
}
