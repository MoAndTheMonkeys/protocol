import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { can, type Role } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api } from "../../lib/api.ts";
import type { Me } from "../../lib/data.ts";
import { isActive, settingsPlaces, type SettingsPlace } from "../../lib/menu.ts";
import { linkClick, navigate, usePath, useTitle } from "../../lib/router.ts";
import { Icon } from "../../ui.tsx";

const BESIDE_MEDIA = "(min-width: 1180px)";
const useBeside = () =>
  useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(BESIDE_MEDIA);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => window.matchMedia(BESIDE_MEDIA).matches,
    () => false,
  );

function SettingsList({ me, role, path }: { me: Me; role: Role; path: string }) {
  const qc = useQueryClient();
  const places = settingsPlaces(role);
  const groups: SettingsPlace["group"][] = ["organisation", "library", "event"];
  const showChecklist = async () => {
    await api("/api/settings/setup", { method: "POST", body: { hidden: false } }).catch(() => null);
    await qc.invalidateQueries({ queryKey: ["me"] });
  };
  return (
    <nav className="set-nav" aria-label={t.navSettings}>
      {groups
        .map((group) => ({ group, items: places.filter((p) => p.group === group) }))
        .filter((g) => g.items.length > 0)
        .map(({ group, items }) => (
          <section key={group} aria-label={t.settingsGroup[group]}>
            <h2>{t.settingsGroup[group]}</h2>
            {items.map((p) => (
              <a key={p.id} href={p.href} data-setting={p.id} onClick={linkClick} aria-current={isActive(p, path) ? "page" : undefined}>
                <Icon name={p.icon} />
                <span>
                  <b>{p.label}</b>
                  <small>{p.changes}</small>
                </span>
                <Icon name="chev" size={18} />
              </a>
            ))}
          </section>
        ))}
      {can(role, "library.manage") && me.settings?.setup.hidden && (
        <button type="button" className="link" onClick={() => void showChecklist()}>
          {t.showChecklist}
        </button>
      )}
    </nav>
  );
}

export function SettingsFrame({ me, role, children }: { me: Me; role: Role; children: ReactNode }) {
  const path = usePath();
  const beside = useBeside();
  return (
    <div className={beside ? "set" : undefined}>
      {beside ? (
        <SettingsList me={me} role={role} path={path} />
      ) : (
        <a className="backlink set-back" href="/settings" onClick={linkClick}>
          <Icon name="back" size={18} />
          {t.navSettings}
        </a>
      )}
      {children}
    </div>
  );
}

export function SettingsHome({ me, role }: { me: Me; role: Role }) {
  useTitle(t.navSettings);
  const beside = useBeside();
  const first = settingsPlaces(role)[0]!.href;
  useEffect(() => {
    if (beside) navigate(first, { replace: true });
  }, [beside, first]);
  return (
    <main className="page">
      <h1 className="title">{t.navSettings}</h1>
      <SettingsList me={me} role={role} path="" />
    </main>
  );
}
