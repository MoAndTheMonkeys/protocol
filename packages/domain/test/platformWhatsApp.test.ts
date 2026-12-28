import { describe, expect, it } from "vitest";
import {
  buttonId,
  buttonRef,
  checkPlatformTemplate,
  chooseSender,
  cleanLimit,
  fillPlatformTemplate,
  limitRoom,
  monthRange,
  parseAccountAlerts,
  platformBodyValues,
  platformConfigOf,
  platformDateText,
  platformTemplate,
  platformTemplateComponents,
  platformTemplateInfo,
  PLATFORM_AMBIGUOUS_MS,
  PLATFORM_ANSWER_PATH,
  PLATFORM_REPLY_HORIZON_MS,
  PLATFORM_TEMPLATES,
  riyadhAt,
  riyadhDayStart,
  riyadhMonth,
  riyadhMonthStart,
  routeByLatest,
  stopTargets,
  templateParamText,
  isPlatformProvider,
} from "../src/index.ts";

const REF = "r_abcdefghijklmnop";
const HOUR = 60 * 60 * 1000;
const NOW = riyadhAt("2026-12-20", "15:00")!;

describe("the shared templates' wording (Meta's rules)", () => {
  it("has the invitation, reminder and event day templates in Arabic and English", () => {
    const keys = PLATFORM_TEMPLATES.map((t) => `${t.name}:${t.language}`).sort();
    expect(keys).toEqual([
      "protocol_event_day:ar",
      "protocol_event_day:en",
      "protocol_invitation:ar",
      "protocol_invitation:en",
      "protocol_reminder:ar",
      "protocol_reminder:en",
    ]);
    expect(PLATFORM_TEMPLATES.every((t) => t.category === "MARKETING")).toBe(true);
  });

  it("never starts or ends a body with a variable, numbers them 1 to 4 in order, and keeps Meta's limits", () => {
    for (const t of PLATFORM_TEMPLATES) {
      expect(t.body.trim().startsWith("{{")).toBe(false);
      expect(t.body.trim().endsWith("}}")).toBe(false);
      expect([...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4]);
      expect(t.body, "no two variables touching").not.toMatch(/\}\}\s*\{\{/);
      expect(t.body.length).toBeLessThanOrEqual(1024);
      expect(t.footer.length).toBeLessThanOrEqual(60);
      for (const b of t.buttons) expect(b.text.length).toBeLessThanOrEqual(25);
      const types = t.buttons.map((b) => b.type);
      expect(types.lastIndexOf("QUICK_REPLY"), "quick replies first, then the one link button").toBeLessThan(types.indexOf("URL"));
      expect(types.filter((x) => x === "URL")).toHaveLength(1);
      const url = t.buttons.find((b) => b.type === "URL");
      expect(url && "url" in url ? url.url : "").toBe(PLATFORM_ANSWER_PATH);
      expect(PLATFORM_ANSWER_PATH.endsWith("{{1}}")).toBe(true);
      expect(new RegExp(`[${String.fromCharCode(8211, 8212)}]`).test(t.body + t.footer + t.buttons.map((b) => b.text).join(""))).toBe(
        false,
      );
    }
  });

  it("finds a template by name and language only", () => {
    expect(platformTemplate("protocol_invitation", "ar")?.kind).toBe("invitation");
    expect(platformTemplate("protocol_invitation", "fr")).toBeNull();
    expect(platformTemplate("client_own_template", "ar")).toBeNull();
  });
});

describe("the shared templates' parameters", () => {
  const v = {
    orgNameAr: "دار النموذج (تجريبي)",
    orgNameEn: "Sample House (demo)",
    eventName: "حفل الافتتاح",
    eventNameEn: "Opening night",
    startsOn: "2026-12-31",
    venue: "القاعة الكبرى",
    token: "tok_abc123",
  };

  it("puts the organisation's display name first, then the event, the date and the place", () => {
    const ar = platformTemplate("protocol_invitation", "ar")!;
    expect(platformBodyValues(ar, v)).toEqual(["دار النموذج (تجريبي)", "حفل الافتتاح", "31 ديسمبر 2026", "القاعة الكبرى"]);
    const en = platformTemplate("protocol_invitation", "en")!;
    expect(platformBodyValues(en, v)).toEqual(["Sample House (demo)", "Opening night", "31 December 2026", "القاعة الكبرى"]);
    expect(fillPlatformTemplate(ar, platformBodyValues(ar, v))).toBe(
      "تتشرف دار النموذج (تجريبي) بدعوتكم لحضور حفل الافتتاح يوم 31 ديسمبر 2026 في القاعة الكبرى. نرجو التكرم بالرد بأحد الأزرار أدناه أو من رابط الرد الخاص بكم.",
    );
  });

  it("falls back to the Arabic name in English, and says 'to be confirmed' for a missing date or place", () => {
    const en = platformTemplate("protocol_reminder", "en")!;
    expect(platformBodyValues(en, { ...v, orgNameEn: null, eventNameEn: null, startsOn: null, venue: "  " })).toEqual([
      "دار النموذج (تجريبي)",
      "حفل الافتتاح",
      "to be confirmed",
      "to be confirmed",
    ]);
    expect(platformDateText("قريبا", "ar")).toBe("قريبا");
    expect(platformDateText(null, "ar")).toBe("يحدد لاحقا");
  });

  it("cleans values the way Meta takes them: no new lines or tabs, no runs of spaces, at most 200 characters", () => {
    expect(templateParamText("قاعة\nالفحص\t  الكبرى     ", "x")).toBe("قاعة الفحص الكبرى");
    expect(templateParamText("", "fallback")).toBe("fallback");
    expect(templateParamText("a".repeat(300), "x")).toHaveLength(200);
  });

  it("builds the components: four body values, each quick reply's own button id, and the token on the link button", () => {
    const t = platformTemplate("protocol_invitation", "ar")!;
    const c = platformTemplateComponents(t, v, REF);
    expect(c[0]).toEqual({ type: "body", parameters: platformBodyValues(t, v).map((text) => ({ type: "text", text })) });
    expect(c.slice(1)).toEqual([
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: buttonId("attend", REF) }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: buttonId("decline", REF) }] },
      { type: "button", sub_type: "quick_reply", index: "2", parameters: [{ type: "payload", payload: buttonId("stop", REF) }] },
      { type: "button", sub_type: "url", index: "3", parameters: [{ type: "text", text: "tok_abc123" }] },
    ]);
    expect(JSON.stringify(c.slice(1, 4)), "the payloads carry the message's reference only").not.toContain("tok_abc123");
  });

  it("accepts only our approved invitation and reminder templates on the shared number", () => {
    const info = platformTemplateInfo(platformTemplate("protocol_invitation", "en")!);
    expect(checkPlatformTemplate(info).ok).toBe(true);
    expect(checkPlatformTemplate({ ...info, status: "PAUSED" })).toEqual({ ok: false, error: "template_not_approved" });
    expect(checkPlatformTemplate({ ...info, name: "client_template" })).toEqual({ ok: false, error: "template_not_platform" });
    expect(checkPlatformTemplate(platformTemplateInfo(platformTemplate("protocol_event_day", "ar")!))).toEqual({
      ok: false,
      error: "template_kind_unsupported",
    });
  });
});

describe("which sender an organisation uses", () => {
  it("keeps the organisation's own number first, then the shared one only when switched on, configured and not held", () => {
    const base = { ownConnected: false, platformEnabled: true, platformConfigured: true, platformHeld: false };
    expect(chooseSender({ ...base, ownConnected: true })).toEqual({ kind: "own" });
    expect(chooseSender({ ...base, ownConnected: true, platformHeld: true })).toEqual({ kind: "own" });
    expect(chooseSender(base)).toEqual({ kind: "platform" });
    expect(chooseSender({ ...base, platformEnabled: false })).toEqual({ kind: "none", code: "channel_not_connected" });
    expect(chooseSender({ ...base, platformConfigured: false })).toEqual({ kind: "none", code: "platform_not_configured" });
    expect(chooseSender({ ...base, platformHeld: true })).toEqual({ kind: "none", code: "platform_held" });
  });

  it("reads the provider from the Worker's secrets, with the fake only where allowed", () => {
    const meta = {
      WHATSAPP_PLATFORM_PROVIDER: "meta",
      WHATSAPP_PLATFORM_KEY: "k".repeat(20),
      WHATSAPP_PLATFORM_PHONE_ID: "123456789012345",
      WHATSAPP_PLATFORM_APP_SECRET: "s".repeat(16),
      WHATSAPP_PLATFORM_VERIFY_TOKEN: "v".repeat(16),
    };
    expect(platformConfigOf(meta, false)).toEqual({ ok: true, provider: "meta" });
    expect(platformConfigOf({ ...meta, WHATSAPP_PLATFORM_APP_SECRET: "" }, false).ok).toBe(false);
    expect(platformConfigOf({ ...meta, WHATSAPP_PLATFORM_PHONE_ID: "not-digits" }, false).ok).toBe(false);
    expect(
      platformConfigOf(
        { WHATSAPP_PLATFORM_PROVIDER: "360dialog", WHATSAPP_PLATFORM_KEY: "k".repeat(20), WHATSAPP_PLATFORM_VERIFY_TOKEN: "v".repeat(16) },
        false,
      ),
    ).toEqual({ ok: true, provider: "360dialog" });
    expect(platformConfigOf({ WHATSAPP_PLATFORM_PROVIDER: "fake", WHATSAPP_PLATFORM_VERIFY_TOKEN: "v".repeat(16) }, false).ok).toBe(false);
    expect(platformConfigOf({ WHATSAPP_PLATFORM_PROVIDER: "fake", WHATSAPP_PLATFORM_VERIFY_TOKEN: "v".repeat(16) }, true)).toEqual({
      ok: true,
      provider: "fake",
    });
    expect(platformConfigOf({}, true)).toEqual({ ok: false, code: "platform_not_configured" });
    expect(isPlatformProvider("platform:meta")).toBe(true);
    expect(isPlatformProvider("360dialog")).toBe(false);
  });
});

describe("daily and monthly limits", () => {
  it("counts the day and the month in Riyadh time", () => {
    const lateUtc = riyadhAt("2027-01-01", "01:00")!;
    expect(riyadhMonth(lateUtc)).toBe("2027-01");
    expect(riyadhDayStart(lateUtc)).toBe(Date.UTC(2026, 11, 31, 21, 0, 0));
    expect(riyadhMonthStart(NOW)).toBe(Date.UTC(2026, 10, 30, 21, 0, 0));
    expect(monthRange("2026-12")).toEqual({ from: Date.UTC(2026, 10, 30, 21), to: Date.UTC(2026, 11, 31, 21) });
    expect(monthRange("2026-13")).toBeNull();
  });

  it("lets a send through only when both limits have room", () => {
    expect(limitRoom({ daily: 10, monthly: 100 }, { today: 7, month: 50 }, 3)).toEqual({ ok: true, left: 3 });
    expect(limitRoom({ daily: 10, monthly: 100 }, { today: 7, month: 50 }, 4)).toEqual({
      ok: false,
      code: "platform_daily_limit",
      left: 3,
    });
    expect(limitRoom({ daily: 10, monthly: 100 }, { today: 0, month: 98 }, 3)).toEqual({
      ok: false,
      code: "platform_monthly_limit",
      left: 2,
    });
    expect(limitRoom({ daily: 0, monthly: 100 }, { today: 0, month: 0 }, 1).ok).toBe(false);
  });

  it("takes a limit as whole digits only", () => {
    expect(cleanLimit("250", 500)).toBe(250);
    expect(cleanLimit(undefined, 500)).toBe(500);
    expect(cleanLimit("-1", 500)).toBeNull();
    expect(cleanLimit("2.5", 500)).toBeNull();
    expect(cleanLimit(2_000_000, 500)).toBeNull();
  });
});

describe("where a message to the shared number belongs", () => {
  it("routes a button by its reference only", () => {
    expect(buttonRef(buttonId("attend", REF))).toBe(REF);
    expect(buttonRef("سأحضر")).toBeNull();
  });

  it("routes free text to the organisation of the latest message sent to that number", () => {
    const sent = [
      { orgId: "org_a", messageId: "m1", at: NOW - 5 * 24 * HOUR },
      { orgId: "org_b", messageId: "m2", at: NOW - 2 * HOUR },
    ];
    expect(routeByLatest(sent, NOW)).toEqual({ ok: true, orgId: "org_b", messageId: "m2" });
  });

  it("is ambiguous when another organisation wrote to the number within a day of the latest message", () => {
    const sent = [
      { orgId: "org_a", messageId: "m1", at: NOW - 3 * HOUR },
      { orgId: "org_b", messageId: "m2", at: NOW - 2 * HOUR },
    ];
    expect(routeByLatest(sent, NOW)).toEqual({ ok: false, reason: "ambiguous" });
    const sameOrganisationTwice = [{ ...sent[0]!, orgId: "org_b" }, sent[1]!];
    expect(routeByLatest(sameOrganisationTwice, NOW)).toEqual({ ok: true, orgId: "org_b", messageId: "m2" });
    const justOverTheAmbiguousWindowApart = [{ ...sent[0]!, at: NOW - 2 * HOUR - PLATFORM_AMBIGUOUS_MS - 1 }, sent[1]!];
    expect(routeByLatest(justOverTheAmbiguousWindowApart, NOW), "the latest wins").toEqual({
      ok: true,
      orgId: "org_b",
      messageId: "m2",
    });
  });

  it("is unknown for a number nobody wrote to, or only long ago", () => {
    expect(routeByLatest([], NOW)).toEqual({ ok: false, reason: "unknown" });
    expect(routeByLatest([{ orgId: "org_a", messageId: "m1", at: NOW - PLATFORM_REPLY_HORIZON_MS - 1 }], NOW)).toEqual({
      ok: false,
      reason: "unknown",
    });
  });

  it("stops a number for every organisation that wrote to it from the shared number", () => {
    expect(stopTargets([{ orgId: "org_b" }, { orgId: "org_a" }, { orgId: "org_b" }])).toEqual(["org_a", "org_b"]);
    expect(stopTargets([])).toEqual([]);
  });
});

describe("Meta's warnings about the shared number", () => {
  const hook = (field: string, value: Record<string, unknown>) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "1234567890", changes: [{ field, value }] }],
  });

  it("holds sending on a flagged or downgraded number, a paused or disabled template, a red template or a restricted account", () => {
    expect(
      parseAccountAlerts(
        hook("phone_number_quality_update", { display_phone_number: "15550000000", event: "FLAGGED", current_limit: "TIER_1K" }),
      ),
    ).toEqual([{ kind: "quality_low", holds: true, detail: "FLAGGED TIER_1K" }]);
    expect(parseAccountAlerts(hook("phone_number_quality_update", { event: "DOWNGRADE" }))[0]?.holds).toBe(true);
    expect(
      parseAccountAlerts(
        hook("message_template_status_update", {
          event: "PAUSED",
          message_template_name: "protocol_invitation",
          message_template_language: "ar",
          reason: "NONE",
        }),
      ),
    ).toEqual([{ kind: "template_paused", holds: true, detail: "PAUSED protocol_invitation ar" }]);
    expect(
      parseAccountAlerts(
        hook("message_template_status_update", {
          event: "DISABLED",
          message_template_name: "protocol_reminder",
          message_template_language: "en-US",
        }),
      )[0],
    ).toEqual({
      kind: "template_disabled",
      holds: true,
      detail: "DISABLED protocol_reminder en-US",
    });
    expect(
      parseAccountAlerts(
        hook("message_template_quality_update", {
          previous_quality_score: "YELLOW",
          new_quality_score: "RED",
          message_template_name: "protocol_invitation",
          message_template_language: "ar",
        }),
      )[0]?.holds,
    ).toBe(true);
    expect(parseAccountAlerts(hook("account_update", { event: "ACCOUNT_RESTRICTION" }))[0]).toEqual({
      kind: "account_restricted",
      holds: true,
      detail: "ACCOUNT_RESTRICTION",
    });
  });

  it("records good news without holding, and ignores message webhooks", () => {
    expect(
      parseAccountAlerts(hook("phone_number_quality_update", { event: "THROUGHPUT_UPGRADE", current_limit: "TIER_UNLIMITED" })),
    ).toEqual([{ kind: "quality_ok", holds: false, detail: "THROUGHPUT_UPGRADE TIER_UNLIMITED" }]);
    expect(
      parseAccountAlerts(
        hook("message_template_status_update", {
          event: "APPROVED",
          message_template_name: "protocol_invitation",
          message_template_language: "ar",
        }),
      )[0]?.holds,
    ).toBe(false);
    expect(parseAccountAlerts(hook("messages", { statuses: [{ id: "wamid.1", status: "delivered" }] }))).toEqual([]);
    expect(parseAccountAlerts(null)).toEqual([]);
  });

  it("keeps a warning's detail to plain words, letters, digits and _.:- only", () => {
    const a = parseAccountAlerts(
      hook("message_template_status_update", {
        event: "PAUSED",
        message_template_name: "حفل <script> x_1",
        message_template_language: "ar",
      }),
    );
    expect(a[0]?.detail).toBe("PAUSED scriptx_1 ar");
  });
});
