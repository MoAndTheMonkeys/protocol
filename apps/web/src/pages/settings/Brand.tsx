import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { checkBrand, DEFAULT_BRANDING, textOn, type Branding } from "@protocol/domain";
import { t } from "../../strings.ts";
import { ApiError } from "../../lib/api.ts";
import { applyBranding, DEFAULT_LOGO } from "../../lib/brand.ts";
import type { Me } from "../../lib/data.ts";
import { pick } from "../../lib/i18n.ts";
import { logoReadable } from "../../lib/logo.ts";
import { Notice } from "../../kit.tsx";
import { StatusTag } from "../../ui.tsx";

const MAX_LOGO_BYTES = 300 * 1024;
const PALETTES = [
  { primary: DEFAULT_BRANDING.primary, secondary: DEFAULT_BRANDING.secondary },
  { primary: "#1E3055", secondary: "#C8963A" },
  { primary: "#0F5C4D", secondary: "#E9C46A" },
  { primary: "#5B2A86", secondary: "#E0B04A" },
  { primary: "#7A1F2B", secondary: "#D9B26F" },
  { primary: "#1F2A37", secondary: "#7FB3D5" },
];

export const brandError = (e: unknown) => (e instanceof ApiError && e.code.startsWith("logo_") ? t.logoNotImage : t.errorGeneric);

function readLogo(file: File, onLogo: (logo: string) => void, onRefused: (msg: string) => void) {
  if (file.size > MAX_LOGO_BYTES) return onRefused(t.logoTooBig);
  const reader = new FileReader();
  reader.onload = async () => {
    const logo = String(reader.result);
    if (!(await logoReadable(logo))) return onRefused(t.logoNotImage);
    onLogo(logo);
  };
  reader.readAsDataURL(file);
}

function useLiveBranding(b: Branding) {
  const qc = useQueryClient();
  useEffect(() => applyBranding(b), [b]);
  useEffect(() => () => applyBranding(qc.getQueryData<Me>(["me"])?.branding), [qc]);
}

export function BrandFields({
  b,
  onChange,
  onRefused,
}: {
  b: Branding;
  onChange: (change: (b: Branding) => Branding) => void;
  onRefused: (msg: string | null) => void;
}) {
  useLiveBranding(b);
  const set = (part: Partial<Branding>) => onChange((x) => ({ ...x, ...part }));
  const color = (key: "primary" | "secondary") => (
    <label className="swatch">
      <span>{t[key]}</span>
      <input type="color" value={b[key]} onChange={(e) => set({ [key]: e.target.value.toUpperCase() })} />
    </label>
  );
  return (
    <>
      <div className="grid2">
        <label className="field">
          <span>{t.orgNameAr}</span>
          <input className="input" value={b.nameAr} placeholder={t.orgNamePh} onChange={(e) => set({ nameAr: e.target.value })} />
        </label>
        <label className="field">
          <span>
            {t.orgNameEn} ({t.optional})
          </span>
          <input className="input" dir="ltr" value={b.nameEn ?? ""} onChange={(e) => set({ nameEn: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span>{t.logo}</span>
        <div className="logo-box">
          <img src={b.logo ?? DEFAULT_LOGO} alt="" />
          <label className="btn small">
            {t.uploadLogo}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                onRefused(null);
                readLogo(file, (logo) => set({ logo }), onRefused);
              }}
            />
          </label>
          {b.logo && (
            <button type="button" className="btn small" onClick={() => set({ logo: null })}>
              {t.removeLogo}
            </button>
          )}
        </div>
      </div>
      <div className="field">
        <span>{t.colors}</span>
        <div className="palettes" role="group" aria-label={t.suggestedColors}>
          {PALETTES.map((p, i) => (
            <button
              key={p.primary}
              type="button"
              aria-pressed={b.primary === p.primary && b.secondary === p.secondary}
              aria-label={t.colorsN(i + 1)}
              onClick={() => set(p)}
            >
              <i style={{ background: p.primary }} />
              <i style={{ background: p.secondary }} />
            </button>
          ))}
          {color("primary")}
          {color("secondary")}
        </div>
        {!checkBrand(b.primary, b.secondary).ok && <Notice tone="warn">{t.contrastLow}</Notice>}
      </div>
      <div className="minipreview" aria-label={t.preview}>
        <div className="mp-top">
          <img src={b.logo ?? DEFAULT_LOGO} alt="" />
          <b>{pick(b.nameAr || t.orgNamePh, b.nameEn)}</b>
        </div>
        <div className="mp-body">
          <div className="meta">
            <StatusTag status="confirmed" />
            <StatusTag status="no_answer" />
            <StatusTag status="declined" />
          </div>
          <div className="row-actions">
            <span className="btn primary small">{t.previewButton}</span>
            <span className="btn small" style={{ background: b.secondary, borderColor: b.secondary, color: textOn(b.secondary) }}>
              {t.secondary}
            </span>
          </div>
        </div>
      </div>
      <small className="sub">{t.livePreviewNote}</small>
    </>
  );
}
