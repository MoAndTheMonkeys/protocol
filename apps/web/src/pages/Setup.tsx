import { useEffect, useState } from "react";
import { can, type Branding } from "@protocol/domain";
import { t } from "../strings.ts";
import { useAssistantUsage, useConfig, type Me } from "../lib/data.ts";
import { useTitle } from "../lib/router.ts";
import { Notice, PageHead, useAction } from "../kit.tsx";
import { BrandFields, brandError } from "./settings/Brand.tsx";
import { useSaves } from "./settings/parts.tsx";

export function Setup({ me }: { me: Me }) {
  useTitle(t.settingsPlace.setup.label);
  const config = useConfig();
  const { send, toast } = useSaves(["me"]);
  const act = useAction(brandError);
  const [refused, setRefused] = useState<string | null>(null);
  const [b, setB] = useState<Branding>(me.branding);
  const [assistant, setAssistant] = useState(Boolean(me.branding.assistantEnabled));
  const [importAi, setImportAi] = useState(Boolean(me.branding.importAiEnabled));
  const canSwitchAssistant = Boolean(config.data?.assistantConfigured);
  const canSwitchImportAi = Boolean(config.data?.importAiConfigured) && me.role === "admin";
  useEffect(() => {
    if (canSwitchImportAi && window.location.hash === "#import-ai")
      void document.getElementById("import-ai")?.scrollIntoView({ block: "center" });
  }, [canSwitchImportAi]);
  const body = { ...b, assistantEnabled: assistant, ...(canSwitchImportAi ? { importAiEnabled: importAi } : {}) };
  const problem = refused ?? act.error;
  return (
    <main className="page">
      <PageHead title={t.settingsPlace.setup.label} parts={[t.settingsPlace.setup.changes]} />
      <form
        className="set-form"
        onSubmit={(e) => {
          e.preventDefault();
          setRefused(null);
          void act.run(() => send("/api/branding", "PUT", body, t.saved));
        }}
      >
        <BrandFields b={b} onChange={setB} onRefused={setRefused} />
        {(canSwitchAssistant || canSwitchImportAi) && (
          <section aria-label={t.smartTools}>
            <h2 className="section-title">{t.smartTools}</h2>
            {canSwitchAssistant && (
              <label className="switch">
                <span>
                  {t.assistantSwitch}
                  <small>{t.assistantSwitchHint}</small>
                </span>
                <input type="checkbox" checked={assistant} onChange={(e) => setAssistant(e.target.checked)} />
              </label>
            )}
            {canSwitchImportAi && (
              <div id="import-ai">
                <label className="switch">
                  <span>
                    {t.importAiSwitch}
                    <small>{t.importAiSwitchHint}</small>
                  </span>
                  <input type="checkbox" checked={importAi} onChange={(e) => setImportAi(e.target.checked)} />
                </label>
                <details className="ai-details">
                  <summary>{t.importAiWhatTitle}</summary>
                  <ul className="ai-what">
                    {t.importAiWhat.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              </div>
            )}
            {me.role && can(me.role, "assistant.usage") && <UsageMeter />}
          </section>
        )}
        <div className="set-save">
          {problem && <Notice tone="err">{problem}</Notice>}
          <button className="btn primary block" disabled={act.busy || !b.nameAr.trim()}>
            {t.save}
          </button>
        </div>
      </form>
      {toast}
    </main>
  );
}

function UsageMeter() {
  const usage = useAssistantUsage(true);
  if (!usage.data) return null;
  const u = usage.data;
  const pct = u.capUsd > 0 ? Math.min(100, Math.round((u.spentUsd / u.capUsd) * 100)) : 100;
  return (
    <div className="meter field" aria-label={t.usageTitle}>
      <span>{t.usageTitle}</span>
      <div className="meta" style={{ marginTop: 0 }}>
        <b>{t.usageOf(t.usd(u.spentUsd), t.usd(u.capUsd))}</b>
        <span className="sepdot" />
        <span>{t.usageRequests(u.requests)}</span>
      </div>
      <div className="progress" role="meter" aria-valuemin={0} aria-valuemax={u.capUsd} aria-valuenow={u.spentUsd}>
        <i className={pct >= 100 ? "full" : ""} style={{ width: `${pct}%` }} />
      </div>
      <small>{t.usageCapHint}</small>
    </div>
  );
}
