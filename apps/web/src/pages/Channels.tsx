import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../strings.ts";
import { api, ApiError } from "../lib/api.ts";
import { useConfig, type Me } from "../lib/data.ts";
import { fmtDateTime } from "../lib/format.ts";
import { useChannels, type Channels as ChannelsData } from "../lib/invites.ts";
import { pick } from "../lib/i18n.ts";
import { useTitle } from "../lib/router.ts";
import { ConfirmSheet, Notice, PageHead, useAction } from "../kit.tsx";
import { Icon, PageError, PageLoading, useToast } from "../ui.tsx";
import { Choice } from "./invites/compose.tsx";

const SHORTEST_KEY = 10;

function Facts({ rows }: { rows: (readonly [string, ReactNode] | false)[] }) {
  return (
    <dl className="facts">
      {rows
        .filter((x) => x !== false)
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

const phoneNumber = (n: string) => <bdi dir="ltr">+{n}</bdi>;

function SendingNumber({ data, orgName }: { data: ChannelsData; orgName: string }) {
  const { whatsapp: own, platform: p = null } = data;
  const sender = data.whatsappSender ?? (own ? "own" : null);
  if (sender === "own" && own)
    return (
      <>
        <p className="channel-now">{t.pwSenderOwn}</p>
        <Facts
          rows={[
            own.displayNumber !== null && [t.waDisplayNumber, phoneNumber(own.displayNumber)],
            [t.waProvider, `${t.providerName[own.provider] ?? own.provider}${own.mode ? ` · ${t.modeName[own.mode] ?? own.mode}` : ""}`],
            [t.waWebhookSet, own.webhookSet ? <Icon name="check" size={18} /> : <span className="ms failed">{t.waNotConnectedShort}</span>],
            [t.waConnectedAt, fmtDateTime(own.connectedAt)],
          ]}
        />
        {!own.webhookSet && <Notice tone="warn">{t.waWebhookFailed}</Notice>}
      </>
    );
  if (sender === "platform" && p)
    return (
      <>
        <p className="channel-now">{t.pwSenderPlatform}</p>
        <p className="sub">{t.pwSenderPlatformHint(orgName)}</p>
        <Facts
          rows={[
            p.displayNumber !== null && [t.pwNumber, phoneNumber(p.displayNumber)],
            [t.pwLimitsLabel, t.pwLimits(p.used.today, p.dailyLimit, p.used.month, p.monthlyLimit)],
          ]}
        />
        {p.held && <Notice tone="warn">{t.pwHeld}</Notice>}
        <p className="sub">{t.pwSenderOwnWins}</p>
      </>
    );
  return p && !p.configured ? <Notice tone="warn">{t.pwSenderNotReady}</Notice> : <p className="sub">{t.pwSenderNone}</p>;
}

function ConnectForm({ staging, onDone, onCancel }: { staging: boolean; onDone: (registered: boolean) => void; onCancel?: () => void }) {
  const [fake, setFake] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [mode, setMode] = useState<"production" | "sandbox">("production");
  const [number, setNumber] = useState("");
  const act = useAction((e) => (e instanceof ApiError && t.connectError[e.code]) || t.errorGeneric);
  const connect = () =>
    act.run(async () => {
      const displayNumber = number || undefined;
      const r = await api<{ webhook: "set" | "failed" }>("/api/channels/whatsapp", {
        method: "PUT",
        body: fake ? { provider: "fake", mode: "sandbox", displayNumber } : { provider: "360dialog", apiKey, mode, displayNumber },
      });
      onDone(r.webhook === "set");
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <h3>{t.waCard}</h3>
      {staging && (
        <label className="check">
          <input type="checkbox" checked={fake} onChange={(e) => setFake(e.target.checked)} />
          <span>{t.waFake}</span>
        </label>
      )}
      {!fake && (
        <>
          <label className="field">
            <span>{t.waApiKey}</span>
            <input
              className="input"
              type="password"
              dir="ltr"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              required
              minLength={SHORTEST_KEY}
            />
            <small>{t.waApiKeyHint}</small>
          </label>
          <div className="field">
            <span>{t.waMode}</span>
            <Choice
              label={t.waMode}
              value={mode}
              onChange={setMode}
              options={[
                ["production", t.waModeProduction],
                ["sandbox", t.waModeSandbox],
              ]}
            />
          </div>
        </>
      )}
      <label className="field">
        <span>
          {t.waDisplayNumber} ({t.optional})
        </span>
        <input className="input" type="tel" dir="ltr" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} />
        <small>{t.waDisplayNumberHint}</small>
      </label>
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button type="submit" className="btn primary" disabled={act.busy || (!fake && apiKey.trim().length < SHORTEST_KEY)}>
          {t.waConnect}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {t.cancel}
          </button>
        )}
      </div>
    </form>
  );
}

function MailSender({ data, me, staging, onSaved }: { data: ChannelsData; me: Me; staging: boolean; onSaved: () => Promise<void> }) {
  const saved = { name: data.email?.senderName ?? me.branding.nameAr, fake: data.email?.provider === "fake" };
  const [edited, setEdited] = useState<typeof saved | null>(null);
  const { name, fake } = edited ?? saved;
  const act = useAction();
  const save = () =>
    act.run(async () => {
      await api("/api/channels/email", { method: "PUT", body: { provider: fake ? "fake" : "resend", senderName: name } });
      await onSaved();
      setEdited(null);
    });
  return (
    <section className="channel" aria-labelledby="mail-h">
      <h2 id="mail-h">
        <Icon name="mail" />
        {t.mailCard}
      </h2>
      <p className="channel-now">{t.mailNow(saved.name)}</p>
      <label className="field">
        <span>{t.mailSenderName}</span>
        <input className="input" value={name} maxLength={80} onChange={(e) => setEdited({ name: e.target.value, fake })} />
        <small>{t.mailSenderNameHint}</small>
      </label>
      {staging && (
        <label className="check">
          <input type="checkbox" checked={fake} onChange={(e) => setEdited({ name, fake: e.target.checked })} />
          <span>{t.mailFake}</span>
        </label>
      )}
      {act.error && <Notice tone="err">{act.error}</Notice>}
      <div className="row-actions">
        <button type="button" className="btn" disabled={act.busy || !name.trim()} onClick={() => void save()}>
          {t.mailSave}
        </button>
      </div>
    </section>
  );
}

export function Channels({ me }: { me: Me }) {
  useTitle(t.channelsTitle);
  const qc = useQueryClient();
  const toast = useToast();
  const channels = useChannels();
  const staging = useConfig().data?.environment === "staging";
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const disconnect = useAction();

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["channels"] });
    await qc.invalidateQueries({ queryKey: ["templates"] });
  };
  const saved = async (text: string) => {
    toast.show({ text });
    await refresh();
  };

  if (channels.isLoading) return <PageLoading />;
  if (!channels.data) return <PageError title={t.channelsTitle} what={t.loadWhat.channels} onRetry={() => void channels.refetch()} />;
  const { data } = channels;
  const own = data.whatsapp;
  const sends = Boolean(own) || data.whatsappSender === "platform";

  return (
    <main className="page">
      <PageHead title={t.channelsTitle} />
      <section className="channel" aria-labelledby="sender-h" data-testid="wa-sender">
        <h2 id="sender-h">
          <Icon name="whatsapp" />
          {t.pwSenderTitle}
          <span className={`statusdot ${sends ? "on" : "off"}`}>
            <span className={`dot ${sends ? "" : "off"}`} />
            {sends ? t.waConnected : t.waNotConnectedShort}
          </span>
        </h2>
        <SendingNumber data={data} orgName={pick(me.branding.nameAr, me.branding.nameEn)} />
        {connecting || !sends ? (
          <ConnectForm
            staging={staging}
            onDone={(registered) => {
              setConnecting(false);
              void (registered ? saved(t.saved) : refresh());
            }}
            {...(sends ? { onCancel: () => setConnecting(false) } : {})}
          />
        ) : (
          <div className="row-actions">
            <button type="button" className="btn small" onClick={() => setConnecting(true)}>
              {own ? t.waReconnect : t.waSetUp}
            </button>
            {own && (
              <button type="button" className="btn small danger" onClick={() => setDisconnecting(true)}>
                {t.waDisconnect}
              </button>
            )}
          </div>
        )}
      </section>
      <MailSender data={data} me={me} staging={staging} onSaved={() => saved(t.saved)} />
      <section className="channel" aria-labelledby="sms-h">
        <h2 id="sms-h">
          <Icon name="sms" />
          {t.smsCard}
        </h2>
        <p className="sub">{t.smsSoon}</p>
      </section>
      {disconnecting && (
        <ConfirmSheet
          title={t.waDisconnect}
          text={t.waDisconnectConfirm}
          confirm={t.waDisconnect}
          danger
          act={disconnect}
          onConfirm={async () => {
            await api("/api/channels/whatsapp", { method: "DELETE" });
            setDisconnecting(false);
            await saved(t.waDisconnected);
          }}
          onClose={() => setDisconnecting(false)}
        />
      )}
      {toast.node}
    </main>
  );
}
