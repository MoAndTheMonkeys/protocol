import { useEffect, useRef } from "react";
import type { Branding, CardFont, CardLayout, Guest } from "@protocol/domain";
import { t } from "../../strings.ts";
import { CH, CW, drawCard, loadFont, loadImage, logoFor, type CardGuest } from "../../lib/cardRender.ts";
import { Pick } from "../seating/bits.tsx";

export async function cardArt(draft: CardDraft, bgUrl: string | null | undefined, brand: Branding) {
  const [, upload, logo] = await Promise.all([
    loadFont(draft.font),
    draft.layout.background === "upload" ? loadImage(bgUrl) : null,
    logoFor(brand),
  ]);
  return { upload, logo };
}

export const LangPick = ({ lang, disabled, onPick }: { lang: CardLang; disabled?: boolean; onPick: (l: CardLang) => void }) => (
  <Pick
    label={t.cardLang}
    value={lang}
    disabled={disabled}
    onPick={onPick}
    options={[
      ["ar", "العربية"],
      ["en", "English"],
    ]}
  />
);

export type CardDraft = { font: CardFont; layout: CardLayout };
export type CardLang = "ar" | "en";

export function CardCanvas({
  draft,
  brand,
  guest,
  lang,
  bgUrl,
  className,
  scale = 0.5,
  label,
}: {
  draft: CardDraft;
  brand: Branding;
  guest: CardGuest;
  lang: CardLang;
  bgUrl: string | null;
  className?: string;
  scale?: number;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { upload, logo } = await cardArt(draft, bgUrl, brand);
      if (live && ref.current)
        drawCard(
          ref.current,
          { font: draft.font, layout: draft.layout, brand, guest, lang, words: t.cardWords[lang], upload, logo, links: { answer: null } },
          scale,
        );
    })();
    return () => {
      live = false;
    };
  }, [draft, brand, guest, lang, bgUrl, scale]);
  return <canvas ref={ref} className={className ?? "sx-cardcv"} width={CW * scale} height={CH * scale} role="img" aria-label={label} />;
}

export const asGuest = (g: Guest, place?: string | null): CardGuest => ({
  honorific: g.honorific,
  name: g.name,
  seats: g.seats,
  ...(place === undefined ? {} : { place }),
});
