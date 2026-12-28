import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { fmtDateTime } from "../lib/format.ts";
import { pick } from "../lib/i18n.ts";
import { useTitle } from "../lib/router.ts";
import { ConfirmSheet, Notice, PageHead, useAction } from "../kit.tsx";
import { ErrorBox, Icon, Loading, useToast } from "../ui.tsx";

type WaOrg = {
  id: string;
  nameAr: string;
  nameEn: string | null;
  enabled: boolean;
  dailyLimit: number;
  monthlyLimit: number;
  ownSender: boolean;
  today: number;
  thisMonth: number;
};
type WaState = {
  provider: string | null;
  configured: boolean;
  displayNumber: string | null;
  held: boolean;
  alerts: { id: string; kind: string; holds: boolean; detail: string | null; at: number }[];
  unrouted: { unknown: number; ambiguous: number; unknown_ref: number };
  month: string;
  orgs: WaOrg[];
};
type Counts = { marketing: number; utility: number; service: number; total: number; delivered: number };
type Usage = { month: string; rows: ({ orgId: string; nameAr: string; nameEn: string | null } & Counts)[]; totals: Counts };

const UsageRow = ({ name, counts: c }: { name: string; counts: Counts }) => (
  <tr>
    <th>{name}</th>
    {[c.marketing, c.utility, c.service, c.total, c.delivered].map((n, i) => (
      <td key={i}>{n}</td>
    ))}
  </tr>
);

export function ConsoleWhatsapp() {
  useTitle(`${t.pwTitle} · ${t.consoleTitle}`);
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["console-wa"], queryFn: () => api<WaState>("/api/console/whatsapp"), refetchInterval: 30_000 });
  const [month, setMonth] = useState<string>("");
  useEffect(() => {
    if (!month && state.data?.month) setMonth(state.data.month);
  }, [month, state.data?.month]);
  const usage = useQuery({
    queryKey: ["console-wa-usage", month],
    enabled: Boolean(month),
    queryFn: () => api<Usage>(`/api/console/whatsapp/usage?month=${encodeURIComponent(month)}`),
  });
  const [releasing, setReleasing] = useState(false);
  const act = useAction();
  const webhook = useAction((e) => (e instanceof ApiError ? (t.pwSendError[e.code] ?? t.errorGeneric) : t.errorGeneric));

  if (state.isLoading) return <Loading />;
  if (state.isError || !state.data) return <ErrorBox what={t.loadWhat.whatsapp} onRetry={() => state.refetch()} />;
  const d = state.data;
  const unrouted = d.unrouted.unknown + d.unrouted.ambiguous + d.unrouted.unknown_ref;

  const release = async () => {
    await api("/api/console/whatsapp/release", { method: "POST" });
    setReleasing(false);
    toast.show({ text: t.pwReleased });
    await qc.invalidateQueries({ queryKey: ["console-wa"] });
  };
  const connect = async () => {
    await api("/api/console/whatsapp/webhook", { method: "POST" });
    toast.show({ text: t.pwWebhookDone });
  };

  return (
    <>
      <PageHead title={t.pwTitle} parts={[t.pwConsoleSub]} />
      <section className="card" data-testid="pw-state">
        <table className="data">
          <tbody>
            <tr>
              <th>{t.pwProvider}</th>
              <td>{d.provider ? (t.pwProviderName[d.provider] ?? d.provider) : "·"}</td>
            </tr>
            {d.displayNumber && (
              <tr>
                <th>{t.pwNumber}</th>
                <td>
                  <bdi dir="ltr">+{d.displayNumber}</bdi>
                </td>
              </tr>
            )}
            <tr>
              <th>{t.pwStatus}</th>
              <td>
                {d.configured ? (
                  d.held ? (
                    <span className="ms failed">{t.pwHolds}</span>
                  ) : (
                    <>
                      <Icon name="check" size={18} /> {t.pwReady}
                    </>
                  )
                ) : (
                  <span className="ms failed">{t.pwNotConfigured}</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
        {d.provider === "360dialog" && (
          <div className="row-actions">
            <button type="button" className="btn small" disabled={webhook.busy} onClick={() => void webhook.run(connect)}>
              {t.pwWebhook}
            </button>
          </div>
        )}
        {webhook.error && <Notice tone="err">{webhook.error}</Notice>}
      </section>

      {d.held && (
        <div className="notice warn" role="alert" data-testid="pw-held">
          {t.pwHeldBanner}
          <div className="row-actions">
            <button type="button" className="btn small primary" onClick={() => setReleasing(true)}>
              {t.pwRelease}
            </button>
          </div>
        </div>
      )}
      {d.alerts.length > 0 && (
        <section className="card" aria-labelledby="pw-alerts-h">
          <h2 id="pw-alerts-h" className="section-title">
            {t.pwAlertsTitle}
          </h2>
          <table className="data">
            <tbody>
              {d.alerts.map((a) => (
                <tr key={a.id}>
                  <th>
                    {t.pwAlertKind[a.kind] ?? a.kind}
                    {a.holds ? <small> · {t.pwHolds}</small> : null}
                  </th>
                  <td>
                    <span dir="ltr">{a.detail}</span>
                    <br />
                    <small className="when">{fmtDateTime(a.at)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {unrouted > 0 && <p className="sub">{t.pwUnrouted(unrouted)}</p>}

      <h2 className="section-title">{t.pwOrgsTitle}</h2>
      <div className="events">
        {d.orgs.map((o) => (
          <OrgSwitch
            key={o.id}
            o={o}
            onSaved={() => {
              toast.show({ text: t.pwSaved });
              void qc.invalidateQueries({ queryKey: ["console-wa"] });
            }}
          />
        ))}
      </div>

      <section className="card" aria-labelledby="pw-usage-h" data-testid="pw-usage">
        <h2 id="pw-usage-h" className="section-title">
          {t.pwUsageTitle}
        </h2>
        <p className="sub">{t.pwUsageSub}</p>
        <label className="field">
          <span>{t.pwMonth}</span>
          <input className="input" type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>
        {usage.isLoading && <Loading />}
        {usage.isError && <ErrorBox onRetry={() => usage.refetch()} />}
        {usage.data?.rows.length === 0 && <p className="empty">{t.pwNoUsage}</p>}
        {usage.data && usage.data.rows.length > 0 && (
          <div className="tablewrap">
            <table className="data usage">
              <thead>
                <tr>
                  <th>{t.pwOrg}</th>
                  <th>{t.pwMarketing}</th>
                  <th>{t.pwUtility}</th>
                  <th>{t.pwService}</th>
                  <th>{t.pwTotal}</th>
                  <th>{t.pwDelivered}</th>
                </tr>
              </thead>
              <tbody>
                {usage.data.rows.map((r) => (
                  <UsageRow key={r.orgId} name={pick(r.nameAr, r.nameEn)} counts={r} />
                ))}
                <UsageRow name={t.pwTotalsRow} counts={usage.data.totals} />
              </tbody>
            </table>
          </div>
        )}
      </section>
      {releasing && (
        <ConfirmSheet
          title={t.pwRelease}
          text={t.pwReleaseConfirm}
          confirm={t.pwRelease}
          act={act}
          onConfirm={release}
          onClose={() => setReleasing(false)}
        />
      )}
      {toast.node}
    </>
  );
}

function OrgSwitch({ o, onSaved }: { o: WaOrg; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(o.enabled);
  const [daily, setDaily] = useState(String(o.dailyLimit));
  const [monthly, setMonthly] = useState(String(o.monthlyLimit));
  const act = useAction((e) => (e instanceof ApiError ? (t.pwErrors[e.code] ?? t.errorGeneric) : t.errorGeneric));
  useEffect(() => {
    setEnabled(o.enabled);
    setDaily(String(o.dailyLimit));
    setMonthly(String(o.monthlyLimit));
  }, [o.enabled, o.dailyLimit, o.monthlyLimit]);
  const changed = enabled !== o.enabled || daily !== String(o.dailyLimit) || monthly !== String(o.monthlyLimit);

  const save = async () => {
    const body = { enabled, dailyLimit: daily.trim(), monthlyLimit: monthly.trim() };
    await api(`/api/console/orgs/${o.id}/whatsapp`, { method: "PUT", body });
    onSaved();
  };

  return (
    <form
      className="eventcard orgcard"
      data-testid={`pw-org-${o.id}`}
      onSubmit={(e) => {
        e.preventDefault();
        void act.run(save);
      }}
    >
      <div className="orghead">
        <b>{pick(o.nameAr, o.nameEn)}</b>
        <span className={`pill ${o.enabled ? "health-active" : "health-quiet"}`}>{o.enabled ? t.pwOn : t.pwOff}</span>
      </div>
      <label className="switch">
        <span>
          {t.pwUse}
          {o.ownSender && <small>{t.pwOwnSender}</small>}
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          aria-label={`${t.pwUse}: ${pick(o.nameAr, o.nameEn)}`}
        />
      </label>
      <div className="grid2">
        <label className="field">
          <span>{t.pwDaily}</span>
          <input className="input" inputMode="numeric" dir="ltr" value={daily} onChange={(e) => setDaily(e.target.value)} />
        </label>
        <label className="field">
          <span>{t.pwMonthly}</span>
          <input className="input" inputMode="numeric" dir="ltr" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        </label>
      </div>
      <dl className="stats">
        <div>
          <dt>{t.pwUsedToday}</dt>
          <dd>{o.today}</dd>
        </div>
        <div>
          <dt>{t.pwUsedMonth}</dt>
          <dd>{o.thisMonth}</dd>
        </div>
      </dl>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button className="btn small primary" disabled={act.busy || !changed}>
          {t.save}
        </button>
      </div>
    </form>
  );
}
