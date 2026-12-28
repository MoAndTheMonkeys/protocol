import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  PLATFORM_ACTIONS,
  ROLES,
  SAMPLE_MARK,
  SUPPORT_SCREENSHOT_MAX,
  can,
  canPlatform,
  cleanOrgInput,
  cleanSupportMessage,
  firstName,
  grantsOf,
  listNames,
  makeSampleGuests,
  orgHealth,
  orgSlug,
  parseAllowList,
  platformGrantsOf,
  platformRoleOf,
  previewOf,
  sampleProject,
  screenshotParts,
  shouldAlertSupport,
} from "../src/index.ts";

const owners = "usr_owner_1, Owner@Check.Test";
const support = "usr_support_1\nhelp@check.test";

describe("platform roles come from the server's allow lists", () => {
  it("reads ids and emails, trims and lower-cases emails", () => {
    expect(parseAllowList(" a1 ,B@X.Test;\n c3 ")).toEqual(["a1", "b@x.test", "c3"]);
    expect(parseAllowList(undefined)).toEqual([]);
    expect(parseAllowList("")).toEqual([]);
  });

  it("names a user by id, or by email only when the email is verified", () => {
    expect(platformRoleOf({ id: "usr_owner_1", email: "x@y.test" }, { owners, support })).toBe("owner");
    expect(platformRoleOf({ id: "u9", email: "owner@check.test", emailVerified: true }, { owners, support })).toBe("owner");
    expect(platformRoleOf({ id: "u9", email: "owner@check.test", emailVerified: false }, { owners, support })).toBe(null);
    expect(platformRoleOf({ id: "u9", email: "OWNER@check.test" }, { owners, support })).toBe(null);
    expect(platformRoleOf({ id: "usr_support_1", email: "s@y.test" }, { owners, support })).toBe("support");
    expect(platformRoleOf({ id: "u8", email: "help@check.test", emailVerified: true }, { owners, support })).toBe("support");
  });

  it("gives nobody a platform role when the lists are empty or the user is unknown", () => {
    expect(platformRoleOf({ id: "usr_owner_1", email: "o@x.test", emailVerified: true }, {})).toBe(null);
    expect(platformRoleOf({ id: "someone", email: "someone@x.test", emailVerified: true }, { owners, support })).toBe(null);
    expect(platformRoleOf(null, { owners, support })).toBe(null);
  });

  it("does not match part of an id or an address", () => {
    expect(listNames(["usr_owner_1"], { id: "usr_owner_10", email: "a@b.test" })).toBe(false);
    expect(listNames(["owner@check.test"], { id: "x", email: "xowner@check.test", emailVerified: true })).toBe(false);
  });

  it("an owner wins over support when a user is on both lists", () => {
    expect(platformRoleOf({ id: "u1", email: "a@b.test" }, { owners: "u1", support: "u1" })).toBe("owner");
  });
});

describe("platform permissions", () => {
  it("lets the owner create organisations and support only answer the chat", () => {
    expect(canPlatform("owner", "org.create")).toBe(true);
    expect(canPlatform("owner", "support.reply")).toBe(true);
    expect(canPlatform("support", "support.reply")).toBe(true);
    expect(canPlatform("support", "support.inbox")).toBe(true);
    expect(canPlatform("support", "org.create")).toBe(false);
    expect(canPlatform("support", "org.list")).toBe(false);
  });

  it("gives a client role no platform action at all", () => {
    for (const a of PLATFORM_ACTIONS) {
      expect(canPlatform(null, a)).toBe(false);
      expect(canPlatform(undefined, a)).toBe(false);
      for (const r of ROLES) expect(canPlatform(r as never, a)).toBe(false);
    }
  });

  it("keeps guest data out of every platform grant", () => {
    for (const role of ["owner", "support"] as const) {
      for (const a of platformGrantsOf(role)) {
        expect((ACTIONS as readonly string[]).includes(a)).toBe(false);
        expect(a).not.toMatch(/guest|report|dashboard|event/);
      }
    }
    expect(can("owner" as never, "guest.read")).toBe(false);
    expect(can("support" as never, "dashboard.read")).toBe(false);
  });

  it("lets every organisation role open the support chat", () => {
    for (const r of ROLES) expect(can(r, "support.chat")).toBe(true);
  });

  it("lets only the org admin delete an event", () => {
    expect(can("admin", "event.delete")).toBe(true);
    expect(can("manager", "event.delete")).toBe(false);
    expect(can("coordinator", "event.delete")).toBe(false);
    expect(can("client", "event.delete")).toBe(false);
    expect(grantsOf("client")).not.toContain("event.delete");
  });
});

describe("support messages", () => {
  it("keeps the text, the topic, the page path and the version", () => {
    const r = cleanSupportMessage({
      body: "  عندي مشكلة في الاستيراد \r\n شكرا  ",
      topic: "import",
      page: "/e/ev1/import",
      appVersion: "0.0.0+abc1234",
    });
    expect(r).toEqual({
      ok: true,
      value: {
        body: "عندي مشكلة في الاستيراد \n شكرا",
        topic: "import",
        page: "/e/ev1/import",
        appVersion: "0.0.0+abc1234",
        screenshot: null,
      },
    });
  });

  it("drops a query string and secrets from the page", () => {
    const r = cleanSupportMessage({ body: "x", page: "/e/ev1?q=ريم" });
    expect(r.ok && r.value.page).toBe("/e/ev1");
    const inv = cleanSupportMessage({ body: "x", page: "/invite/SECRETID" });
    expect(inv.ok && inv.value.page).toBe("/invite/:id");
    const ext = cleanSupportMessage({ body: "x", page: "https://evil.test/a" });
    expect(ext.ok && ext.value.page).toBe(null);
  });

  it("refuses an empty message, an unknown topic, a long text and a bad picture", () => {
    expect(cleanSupportMessage({ body: "   " })).toEqual({ ok: false, error: "empty" });
    expect(cleanSupportMessage({ body: "x", topic: "billing" })).toEqual({ ok: false, error: "topic_invalid" });
    expect(cleanSupportMessage({ body: "x".repeat(2001) })).toEqual({ ok: false, error: "body_too_long" });
    expect(cleanSupportMessage({ body: "x", screenshot: "data:text/html;base64,PGI+" })).toEqual({
      ok: false,
      error: "screenshot_invalid",
    });
    expect(cleanSupportMessage({ body: "x", screenshot: "javascript:alert(1)" })).toEqual({ ok: false, error: "screenshot_invalid" });
    expect(cleanSupportMessage({ body: "x", screenshot: `data:image/jpeg;base64,${"A".repeat(SUPPORT_SCREENSHOT_MAX)}` })).toEqual({
      ok: false,
      error: "screenshot_too_large",
    });
  });

  it("takes a topic alone or a picture alone", () => {
    expect(cleanSupportMessage({ topic: "team" }).ok).toBe(true);
    const pic = cleanSupportMessage({ screenshot: "data:image/png;base64,iVBORw0KGgo=" });
    expect(pic.ok && pic.value.screenshot).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(screenshotParts("data:image/png;base64,iVBORw0KGgo=")).toEqual({ type: "image/png", base64: "iVBORw0KGgo=" });
    expect(screenshotParts("data:text/plain;base64,AA==")).toBe(null);
  });

  it("ignores a version that is not a plain version string", () => {
    const r = cleanSupportMessage({ body: "x", appVersion: "<script>" });
    expect(r.ok && r.value.appVersion).toBe(null);
  });

  it("signs our team's replies with first names, Arabic compounds kept whole", () => {
    expect(firstName("سامي أبو تجربة")).toBe("سامي");
    expect(firstName("عبد الله الكرتوني")).toBe("عبد الله");
    expect(firstName("أبو بكر الاختباري")).toBe("أبو بكر");
    expect(firstName("  ريم   التدريبي ")).toBe("ريم");
    expect(firstName("Reem")).toBe("Reem");
    expect(firstName("")).toBe("");
    expect(firstName(null)).toBe("");
  });

  it("mails the support inbox once per burst of messages", () => {
    const now = 1_800_000_000_000;
    expect(shouldAlertSupport(null, now)).toBe(true);
    expect(shouldAlertSupport(now - 60_000, now)).toBe(false);
    expect(shouldAlertSupport(now - 10 * 60_000, now)).toBe(true);
  });

  it("makes a one-line preview", () => {
    expect(previewOf("سطر\nثان", 80)).toBe("سطر ثان");
    expect(previewOf("x".repeat(100), 10)).toHaveLength(10);
  });
});

describe("client organisations", () => {
  it("takes Arabic and English names and the first admin's email", () => {
    expect(cleanOrgInput({ nameAr: " جهة  تجريبية ", nameEn: " Test Org ", adminEmail: " Admin@Org.Test " })).toEqual({
      ok: true,
      nameAr: "جهة تجريبية",
      nameEn: "Test Org",
      adminEmail: "admin@org.test",
    });
    expect(cleanOrgInput({ nameAr: "جهة", adminEmail: "a@b.test" })).toEqual({
      ok: true,
      nameAr: "جهة",
      nameEn: null,
      adminEmail: "a@b.test",
    });
    expect(cleanOrgInput({ nameAr: "", adminEmail: "a@b.test" })).toEqual({ ok: false, error: "name_required" });
    expect(cleanOrgInput({ nameAr: "جهة", adminEmail: "not an email" })).toEqual({ ok: false, error: "email_invalid" });
  });

  it("makes a slug from the English name, or a plain one", () => {
    expect(orgSlug("Test Org (KSA)", "Ab12cd")).toBe("test-org-ksa-ab12cd");
    expect(orgSlug(null, "ab12cd")).toBe("org-ab12cd");
    expect(orgSlug("جهة", "ab12cd")).toBe("org-ab12cd");
  });

  it("reports health from counts and the last activity only", () => {
    const now = 1_800_000_000_000;
    expect(orgHealth({ members: 0, pendingInvites: 1, lastActivityAt: null }, now)).toBe("waiting_admin");
    expect(orgHealth({ members: 3, pendingInvites: 0, lastActivityAt: now - 3_600_000 }, now)).toBe("active");
    expect(orgHealth({ members: 3, pendingInvites: 0, lastActivityAt: now - 30 * 86_400_000 }, now)).toBe("quiet");
    expect(orgHealth({ members: 1, pendingInvites: 0, lastActivityAt: null }, now)).toBe("quiet");
  });
});

describe("the sample project", () => {
  const p = sampleProject("2026-12-05");

  it("is the wedding, marked «تجريبي», three weeks out", () => {
    expect(p.event.nameAr).toContain(SAMPLE_MARK);
    expect(p.event.startsOn).toBe("2026-12-26");
    expect(p.sessions.map((s) => s.name)).toEqual(["الاستقبال", "الحفل", "العشاء"]);
    expect(p.types).toHaveLength(4);
  });

  it("has the demo's invented guests, with no phone and no email", () => {
    expect(p.guests).toHaveLength(180);
    expect(p.guests.every((g) => g.phone === null && g.email === null)).toBe(true);
    expect(p.guests.map((g) => g.name)).toEqual(makeSampleGuests(7).map((g) => g.name));
  });

  it("is the same every time", () => {
    expect(sampleProject("2026-12-05")).toEqual(p);
    expect(new Set(p.guests.map((g) => g.name)).size).toBe(180);
  });
});
