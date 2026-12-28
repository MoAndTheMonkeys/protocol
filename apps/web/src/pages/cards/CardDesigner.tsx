import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { can, CARD_FONTS, isReadOnlyEvent, type CardLayout, type Guest } from "@protocol/domain";
import { t } from "../../strings.ts";
import { api, ApiError } from "../../lib/api.ts";
import { guestLine, loadFont, type CardGuest } from "../../lib/cardRender.ts";
import { useEvent, useGuests, type Me } from "../../lib/data.ts";
import { evName } from "../../lib/i18n.ts";
import { linkClick, useTitle } from "../../lib/router.ts";
import { saveCard, useCard, type CardAnswer } from "../../lib/seating.ts";
import { Notice, PageHead, useAction } from "../../kit.tsx";
import { EventUnavailable, Icon, isNotFound, PageError, PageLoading, useToast } from "../../ui.tsx";
import { fullName, Pick } from "../seating/bits.tsx";
import { asGuest, CardCanvas, LangPick, type CardDraft, type CardLang } from "./CardCanvas.tsx";
import { DesignGroup, GROUPS, type Group } from "./DesignGroup.tsx";
import { shrinkPicture } from "./shrinkPicture.ts";
import "../../styles-cards.css";

type Sample = { key: "long" | "short" | "family"; g: CardGuest };

function samplesOf(guests: Guest[]): Sample[] {
  const live = guests.filter((g) => g.status !== "declined");
  if (!live.length) return [{ key: "long", g: null }];
  const byLength = [...live].sort((a, b) => fullName(b).length - fullName(a).length);
  const long = byLength[0]!;
  const short = byLength.at(-1)!;
  const family = live.find((g) => g.seats > 2);
  return [
    { key: "long", g: asGuest(long) },
    ...(short.id !== long.id ? [{ key: "short" as const, g: asGuest(short) }] : []),
    ...(family ? [{ key: "family" as const, g: asGuest(family) }] : []),
  ];
}

const designOf = (c: CardAnswer): CardDraft => ({ font: c.font, layout: c.layout });

function designError(e: unknown): string {
  const code = (e as { code?: string }).code ?? "";
  if (code === "event_closed") return t.closedAttempt;
  if (code === "stale") return t.cardStale;
  if (code === "design_invalid") return t.cardInvalid(String((e as ApiError).body.field ?? ""));
  if (code === "background_missing") return t.cardBgMissing;
  return (t.pictureErr as Record<string, string>)[code] ?? t.errorGeneric;
}

export function CardDesigner({ eventId, me }: { eventId: string; me: Me }) {
  const role = me.role!;
  const ev = useEvent(eventId);
  const card = useCard(eventId);
  const guests = useGuests(can(role, "guest.read") ? eventId : null);
  const qc = useQueryClient();
  const toast = useToast();
  const act = useAction(designError);
  const [draft, setDraft] = useState<CardDraft | null>(null);
  const [base, setBase] = useState<CardAnswer | null>(null);
  const [lang, setLang] = useState<CardLang>("ar");
  const [sampleKey, setSampleKey] = useState<Sample["key"]>("long");
  const [group, setGroup] = useState<Group>("bg");
  useTitle(`${t.cardTitle}: ${evName(ev.data)}`);
  useEffect(() => {
    for (const f of CARD_FONTS) void loadFont(f);
  }, []);
  useEffect(() => {
    if (!card.data || base) return;
    setBase(card.data);
    setDraft(designOf(card.data));
  }, [card.data, base]);
  const samples = useMemo(() => samplesOf(guests.guests), [guests.guests]);

  if (ev.isLoading || card.isLoading || !draft || !base) {
    if (isNotFound(ev.error, card.error)) return <EventUnavailable />;
    if (card.isError) return <PageError title={t.cardTitle} what={t.loadWhat.cardDesign} onRetry={() => void card.refetch()} />;
    return <PageLoading />;
  }
  const closed = isReadOnlyEvent(ev.data?.status);
  const canEdit = can(role, "card.manage") && !closed;
  const setLayout = (p: Partial<CardLayout>) => setDraft((d) => d && { ...d, layout: { ...d.layout, ...p } });
  const dirty = JSON.stringify(draft) !== JSON.stringify(designOf(base));
  const hold = (answer: CardAnswer) => {
    setBase(answer);
    qc.setQueryData(["card", eventId], answer);
  };
  const save = () =>
    act.run(async () => {
      try {
        const saved = await saveCard(eventId, base.version, draft.font, draft.layout);
        hold(saved);
        setDraft(designOf(saved));
        toast.show({ text: t.cardSaved });
      } catch (e) {
        const current = e instanceof ApiError && e.code === "stale" ? (e.body.current as CardAnswer | undefined) : undefined;
        if (current) {
          hold(current);
          setDraft(designOf(current));
        }
        throw e;
      }
    });
  const background = (method: "PUT" | "DELETE", body?: Blob) =>
    api<{ card: CardAnswer }>(`/api/events/${eventId}/card/background`, { method, body }).then((r) => hold(r.card));
  const upload = (file: File) =>
    act.run(async () => {
      await background("PUT", await shrinkPicture(file, 1800, 0.86));
      setLayout({ background: "upload" });
    });
  const removeUpload = () =>
    act.run(async () => {
      await background("DELETE");
      if (draft.layout.background === "upload") setLayout({ background: "brand" });
    });
  const sample = samples.find((x) => x.key === sampleKey) ?? samples[0]!;

  return (
    <main className="page wide sx-cards">
      <PageHead
        title={t.cardTitle}
        parts={[canEdit ? (dirty ? t.cardUnsaved : base.version ? t.cardIsSaved : t.cardNotYet) : t.cardSub]}
        actions={
          can(role, "invite.send") && (
            <a className="btn small" href={`/e/${eventId}/cards`} onClick={linkClick}>
              <Icon name="report" />
              {t.cardsPdfNav}
            </a>
          )
        }
      />
      {closed ? (
        <Notice tone="warn">
          {t.cardDesignClosed}
          {dirty && ` ${t.belowNotSaved}`}
        </Notice>
      ) : (
        !canEdit && <Notice tone="info">{t.cardReadOnly}</Notice>
      )}
      <div className="sx-cardsplit">
        <section className="sx-preview" aria-label={t.cardPreview}>
          <CardCanvas
            draft={draft}
            brand={me.branding}
            guest={sample.g}
            lang={lang}
            bgUrl={base.background?.url ?? null}
            label={t.cardOf(sample.g ? guestLine(sample.g) : "")}
          />
          <div className="sx-previewpick">
            <Pick
              label={t.cardPreviewWith}
              value={sample.key}
              onPick={setSampleKey}
              options={samples.map((x) => [x.key, t.cardSample[x.key]])}
            />
            <LangPick lang={lang} onPick={setLang} />
          </div>
        </section>
        <section className="sx-controls">
          <div className="seg sx-groups" role="tablist" aria-label={t.cardTitle}>
            {GROUPS.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={group === k} aria-pressed={group === k} onClick={() => setGroup(k)}>
                {t.cardGroup[k]}
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-label={t.cardGroup[group]}>
            <DesignGroup
              group={group}
              draft={draft}
              setFont={(font) => setDraft({ ...draft, font })}
              setLayout={setLayout}
              canEdit={canEdit}
              busy={act.busy}
              uploaded={base.background?.url ?? null}
              onUpload={(file) => void upload(file)}
              onRemoveUpload={() => void removeUpload()}
            />
          </div>
          {act.error && !closed && <Notice tone="err">{act.error}</Notice>}
          {canEdit && dirty && (
            <div className="sx-savebar">
              <button className="btn primary" disabled={act.busy} onClick={() => void save()}>
                {act.busy ? <span className="spinner small" /> : t.cardSave}
              </button>
              <button className="btn" disabled={act.busy} onClick={() => setDraft(designOf(base))}>
                {t.cancel}
              </button>
            </div>
          )}
        </section>
      </div>
      {toast.node}
    </main>
  );
}
