import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t } from "../../strings.ts";
import { ApiError, api } from "../../lib/api.ts";
import { automaticTemplate } from "../../lib/autoTemplate.ts";
import { useConsent, useTemplates, type AutoCardData, type AutoConfigView, type AutoTemplateRef } from "../../lib/invites.ts";
import { useAction } from "../../kit.tsx";

export type Draft = Omit<AutoConfigView, "template"> & { template: AutoTemplateRef | undefined; paused: boolean };

export const autoErrorText = (e: unknown) => (e instanceof ApiError && t.auError[e.code]) || t.errorGeneric;

const savedRules = (d: AutoCardData): Draft => ({
  ...d.config,
  template: d.updatedAt === null ? undefined : d.config.template,
  paused: d.paused,
});
const someRuleOn = (x: Pick<Draft, "invite" | "remind" | "fallback" | "details">) =>
  x.invite.on || x.remind.on || x.fallback.on || x.details.on;

export function useAutoRules(eventId: string, d: AutoCardData, says: (text: string) => void, onSaved: () => void) {
  const qc = useQueryClient();
  const [edited, setEdited] = useState<{ draft: Draft; base: number | null } | null>(null);
  const [changedMeanwhileBy, setChangedMeanwhileBy] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [inviteExisting, setInviteExisting] = useState(false);
  const act = useAction(autoErrorText);
  const templates = useTemplates(d.canEdit && d.whatsapp);
  const consent = useConsent(eventId, d.canEdit && !d.consent);

  const draft = edited?.draft ?? savedRules(d);
  const anyOn = someRuleOn(draft);
  const needsConsent = anyOn && !d.consent;
  const turningInviteOn = draft.invite.on && !d.config.invite.on;
  const usable = (templates.data ?? []).filter((x) => x.usable);
  const needsTemplate = d.whatsapp && (draft.remind.on || (draft.invite.on && draft.invite.channel === "whatsapp"));
  const suggested = needsTemplate && usable[0] ? { name: usable[0].name, language: usable[0].language } : null;
  const template = automaticTemplate({ choice: draft.template, suggested });
  const templateLoading = needsTemplate && draft.template === undefined && templates.isPending;

  const show = (current: AutoCardData) => {
    qc.setQueryData(["auto", eventId], current);
    setEdited(null);
    setAgreed(false);
    setInviteExisting(false);
  };
  const save = () =>
    act.run(async () => {
      setChangedMeanwhileBy(null);
      const { paused, ...config } = draft;
      try {
        const saved = await api<AutoCardData>(`/api/events/${eventId}/auto`, {
          method: "PUT",
          body: {
            config: { ...config, template },
            paused,
            base: edited ? edited.base : d.updatedAt,
            ...(needsConsent ? { consent: agreed } : {}),
            ...(turningInviteOn && inviteExisting ? { inviteExisting: true } : {}),
          },
        });
        show(saved);
        says(t.auSaved);
        onSaved();
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "stale" && e.body.current)) throw e;
        const teammates = e.body.current as AutoCardData;
        show(teammates);
        setChangedMeanwhileBy(teammates.updatedBy ?? "");
      }
    });
  const turnOff = () =>
    act.run(async () => {
      show(await api<AutoCardData>(`/api/events/${eventId}/auto/off`, { method: "POST", body: {} }));
      says(t.auTurnedOff);
      onSaved();
    });

  return {
    draft,
    set: (patch: Partial<Draft>) => {
      setEdited({ draft: { ...draft, ...patch }, base: edited ? edited.base : d.updatedAt });
      setChangedMeanwhileBy(null);
    },
    edit: d.canEdit && d.open,
    whatsapp: d.whatsapp,
    dirty: edited !== null,
    anyOn,
    savedOn: someRuleOn(d.config),
    needsConsent,
    consent: consent.data,
    agreed,
    setAgreed,
    turningInviteOn,
    inviteExisting,
    setInviteExisting,
    usable,
    template,
    templateLoading,
    changedMeanwhileBy,
    act,
    save,
    turnOff,
  };
}
export type AutoRulesState = ReturnType<typeof useAutoRules>;
