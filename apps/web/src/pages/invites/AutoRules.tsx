import { useState, type ReactNode } from "react";
import { latinDigits, MAX_REMINDER_STEPS, type ReminderStep } from "@protocol/domain";
import { t } from "../../strings.ts";
import { languageName, templateKey, templateSnippet, type AutoTemplateRef, type TemplateView } from "../../lib/invites.ts";
import { Icon } from "../../ui.tsx";
import { Choice } from "./compose.tsx";
import type { AutoRulesState, Draft } from "./useAutoRules.ts";

const TEMPLATE_WORDS_SHOWN = 60;

export function NumField({
  value,
  onChange,
  disabled,
  label,
  empty = false,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
  disabled: boolean;
  label?: string;
  empty?: boolean;
}) {
  return (
    <input
      className="input"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      dir="ltr"
      aria-label={label}
      value={value === null ? "" : String(value)}
      disabled={disabled}
      onChange={(e) => {
        const digits = latinDigits(e.target.value).replace(/\D/g, "").slice(0, 6);
        onChange(digits ? Number(digits) : empty ? null : 1);
      }}
    />
  );
}

export function Switch({
  title,
  says,
  on,
  disabled,
  pause = false,
  onChange,
}: {
  title: string;
  says: string;
  on: boolean;
  disabled: boolean;
  pause?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={`switch${pause ? " pause" : ""}`}>
      <span>
        {title}
        <small>{says}</small>
      </span>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Rule({
  title,
  says,
  on,
  disabled,
  onChange,
  children,
}: {
  title: string;
  says: string;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="aurule">
      <Switch
        title={title}
        says={says}
        on={on}
        disabled={disabled}
        onChange={(v) => {
          setOpen(v);
          onChange(v);
        }}
      />
      {on && (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{t.auOptions}</summary>
          <div className="aurule-body">{children}</div>
        </details>
      )}
    </div>
  );
}

function TemplateSelect({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: AutoTemplateRef;
  options: TemplateView[];
  disabled: boolean;
  onChange: (v: AutoTemplateRef) => void;
}) {
  const known = !value || options.some((o) => templateKey(o) === templateKey(value));
  return (
    <label className="field">
      <span>{label}</span>
      <select
        className="input"
        value={value ? templateKey(value) : ""}
        disabled={disabled}
        onChange={(e) => {
          const o = options.find((x) => templateKey(x) === e.target.value);
          onChange(o ? { name: o.name, language: o.language } : null);
        }}
      >
        <option value="">{t.auTemplateNone}</option>
        {!known && (
          <option value={templateKey(value)}>
            {value.name} ({languageName(value.language)})
          </option>
        )}
        {options.map((o) => (
          <option key={templateKey(o)} value={templateKey(o)}>
            {templateSnippet(o).slice(0, TEMPLATE_WORDS_SHOWN)} ({languageName(o.language)})
          </option>
        ))}
      </select>
    </label>
  );
}

function StepRow({
  n,
  step,
  disabled,
  onChange,
  onRemove,
}: {
  n: number;
  step: ReminderStep;
  disabled: boolean;
  onChange: (s: ReminderStep) => void;
  onRemove: () => void;
}) {
  const value = step.kind === "days_before" ? step.days : step.hours;
  const make = (kind: ReminderStep["kind"], v: number): ReminderStep =>
    kind === "days_before" ? { kind, days: v } : { kind: "hours_after", hours: v };
  return (
    <div className="austep">
      <b>{t.auStepN(n)}</b>
      <select
        className="input"
        aria-label={t.auStepKind}
        value={step.kind}
        disabled={disabled}
        onChange={(e) =>
          onChange(
            e.target.value === "days_before"
              ? make("days_before", Math.min(60, Math.max(1, value)))
              : make("hours_after", Math.max(1, value)),
          )
        }
      >
        <option value="days_before">{t.auStepKindDays}</option>
        <option value="hours_after">{t.auStepKindHours}</option>
      </select>
      <NumField label={t.auStepValue} value={value} disabled={disabled} onChange={(v) => onChange(make(step.kind, v ?? 1))} />
      {!disabled && (
        <button type="button" className="iconbtn" aria-label={t.auRemoveStep} onClick={onRemove}>
          <Icon name="trash" size={18} />
        </button>
      )}
    </div>
  );
}

function RemindSteps({ steps, edit, onChange }: { steps: ReminderStep[]; edit: boolean; onChange: (x: Draft["remind"]) => void }) {
  return (
    <>
      {steps.map((step, i) => (
        <StepRow
          key={i}
          n={i + 1}
          step={step}
          disabled={!edit}
          onChange={(next) => onChange({ on: true, steps: steps.map((x, j) => (j === i ? next : x)) })}
          onRemove={() => onChange({ on: steps.length > 1, steps: steps.filter((_, j) => j !== i) })}
        />
      ))}
      {edit && steps.length < MAX_REMINDER_STEPS && (
        <button
          type="button"
          className="btn small"
          onClick={() => onChange({ on: true, steps: [...steps, { kind: "hours_after", hours: 48 }] })}
        >
          <Icon name="plus" size={16} />
          {t.auAddStep}
        </button>
      )}
      <p className="hint">{t.auRemindHint}</p>
    </>
  );
}

const FIRST_REMINDER: ReminderStep[] = [{ kind: "days_before", days: 2 }];
const stepSays = (s: ReminderStep) => (s.kind === "days_before" ? t.auStepDays(s.days) : t.auStepHours(s.hours));

export function AutoRules({ a, notInvited, inviteSince }: { a: AutoRulesState; notInvited: number; inviteSince: string | null }) {
  const { draft, set, edit, whatsapp } = a;
  const { invite, remind, fallback, details } = draft;
  const steps = remind.steps.length ? remind.steps : FIRST_REMINDER;
  return (
    <div className="aurules">
      <Rule
        title={t.auInvite}
        says={t.auInviteSays(invite.channel === "whatsapp")}
        on={invite.on}
        disabled={!edit}
        onChange={(on) => set({ invite: { ...invite, on } })}
      >
        <Choice
          label={t.auChannel}
          value={invite.channel}
          disabled={!edit}
          onChange={(channel) => set({ invite: { ...invite, channel } })}
          options={[
            ["whatsapp", t.auChannelWa],
            ["email", t.auChannelMail],
          ]}
        />
        <p className="hint">
          {t.auChannelHint} {t.auInviteHint}
        </p>
        {a.turningInviteOn && notInvited > 0 && (
          <label className="check">
            <input type="checkbox" checked={a.inviteExisting} onChange={(e) => a.setInviteExisting(e.target.checked)} />
            <span>{t.auInviteExisting(notInvited)}</span>
          </label>
        )}
        {!a.turningInviteOn && inviteSince && <p className="hint">{inviteSince}</p>}
      </Rule>
      <Rule
        title={t.auRemind}
        says={t.auRemindSays(steps.map(stepSays))}
        on={remind.on}
        disabled={!edit}
        onChange={(on) => set({ remind: { on, steps: on ? steps : remind.steps } })}
      >
        <RemindSteps steps={remind.steps} edit={edit} onChange={(next) => set({ remind: next })} />
      </Rule>
      <Rule
        title={t.auFallback}
        says={t.auFallbackSays(fallback.hours)}
        on={fallback.on}
        disabled={!edit}
        onChange={(on) => set({ fallback: { ...fallback, on } })}
      >
        <label className="field">
          <span>{t.auFallbackHours}</span>
          <NumField value={fallback.hours} disabled={!edit} onChange={(v) => set({ fallback: { ...fallback, hours: v ?? 1 } })} />
        </label>
        <p className="hint">{t.auFallbackHint}</p>
      </Rule>
      <Rule
        title={t.auDetails}
        says={t.auDetailsHint(details.hours)}
        on={details.on}
        disabled={!edit}
        onChange={(on) => set({ details: { ...details, on } })}
      >
        <label className="field">
          <span>{t.auDetailsHours}</span>
          <NumField value={details.hours} disabled={!edit} onChange={(v) => set({ details: { ...details, hours: v ?? 1 } })} />
        </label>
        <label className="field">
          <span>{t.auMapUrl}</span>
          <input
            className="input"
            type="url"
            dir="ltr"
            placeholder="https://"
            value={details.mapUrl ?? ""}
            disabled={!edit}
            onChange={(e) => set({ details: { ...details, mapUrl: e.target.value || null } })}
          />
          <small>{t.auMapUrlHint}</small>
        </label>
        {whatsapp && (
          <TemplateSelect
            label={t.auDetailsTemplate}
            value={draft.detailsTemplate}
            options={a.usable}
            disabled={!edit}
            onChange={(detailsTemplate) => set({ detailsTemplate })}
          />
        )}
      </Rule>
      {a.anyOn && (
        <details className="aurule">
          <summary>{t.auShared}</summary>
          <div className="aurule-body">
            {whatsapp && (invite.on || remind.on) && (
              <>
                <TemplateSelect
                  label={t.auTemplate}
                  value={a.template}
                  options={a.usable}
                  disabled={!edit || a.templateLoading}
                  onChange={(template) => set({ template })}
                />
                <p className="hint">{t.auTemplateHint}</p>
              </>
            )}
            <label className="field">
              <span>{t.auEventLimit}</span>
              <NumField value={draft.eventLimit} empty disabled={!edit} onChange={(eventLimit) => set({ eventLimit })} />
              <small>{t.auEventLimitHint}</small>
            </label>
          </div>
        </details>
      )}
    </div>
  );
}
