import { describe, expect, it } from "vitest";
import { cloudApiBody, dialog360, DIALOG360 } from "../src/channels/dialog360.ts";
import { fakeEmail, fakeWhatsApp, FAKE_TEMPLATES } from "../src/channels/fake.ts";
import { mailAllowed } from "../src/channels/index.ts";
import { retryPlan, whatsappText, WHATSAPP_FOOTER } from "../src/invitations/plan.ts";
import { randomToken, sameSecret, seal, sha256Hex, unseal } from "../src/secrets.ts";
import type { Env } from "../src/env.ts";
import { fakeFetch, json, REF, TO } from "./fakeFetch.ts";

describe("360dialog adapter", () => {
  it("sends a template in Cloud API format to production with the D360-API-KEY header", async () => {
    const { f, calls } = fakeFetch(() =>
      json(200, { messaging_product: "whatsapp", contacts: [{ wa_id: TO }], messages: [{ id: "wamid.1" }] }),
    );
    const wa = dialog360("test-key-123456", "production", f);
    const components = [{ type: "body" as const, parameters: [{ type: "text" as const, text: "ضيف" }] }];
    const r = await wa.send({ type: "template", to: TO, name: "protocol_invitation", language: "ar", components });
    expect(r).toEqual({ ok: true, providerMessageId: "wamid.1" });
    expect(calls[0]!.url).toBe("https://waba-v2.360dialog.io/messages");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.headers["D360-API-KEY"]).toBe("test-key-123456");
    expect(calls[0]!.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: TO,
      type: "template",
      template: { name: "protocol_invitation", language: { code: "ar" }, components },
    });
  });

  it("sends two reply buttons inside an open chat, on the sandbox address", async () => {
    const { f, calls } = fakeFetch(() => json(201, { messages: [{ id: "wamid.2" }] }));
    const wa = dialog360("k".repeat(20), "sandbox", f);
    await wa.send({
      type: "buttons",
      to: TO,
      body: "نص",
      footer: WHATSAPP_FOOTER,
      buttons: [
        { id: `p1:a:${REF}`, title: "سأحضر" },
        { id: `p1:d:${REF}`, title: "أعتذر" },
      ],
    });
    expect(calls[0]!.url).toBe("https://waba-sandbox.360dialog.io/v1/messages");
    expect(calls[0]!.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: TO,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "نص" },
        footer: { text: WHATSAPP_FOOTER },
        action: {
          buttons: [
            { type: "reply", reply: { id: `p1:a:${REF}`, title: "سأحضر" } },
            { type: "reply", reply: { id: `p1:d:${REF}`, title: "أعتذر" } },
          ],
        },
      },
    });
  });

  it("retries on 5xx and timeouts, not on 4xx; keeps the error code only", async () => {
    const five = await dialog360("k".repeat(20), "production", fakeFetch(() => json(503, { error: "busy" })).f).send({
      type: "text",
      to: TO,
      body: "x",
    });
    expect(five).toEqual({ ok: false, retry: true, code: "http_503" });
    const four = await dialog360(
      "k".repeat(20),
      "production",
      fakeFetch(() => json(400, { error: { code: 131026, message: "a guest's name could be here" } })).f,
    ).send({ type: "text", to: TO, body: "x" });
    expect(four).toEqual({ ok: false, retry: false, code: "131026" });
    const slow = await dialog360(
      "k".repeat(20),
      "production",
      fakeFetch(() => {
        throw Object.assign(new Error("t"), { name: "TimeoutError" });
      }).f,
    ).send({ type: "text", to: TO, body: "x" });
    expect(slow).toEqual({ ok: false, retry: true, code: "timeout" });
  });

  it("treats a 429 as final on the sandbox (25 messages in all) but retries it in production", async () => {
    const f = fakeFetch(() => json(429, {})).f;
    expect(await dialog360("k".repeat(20), "sandbox", f).send({ type: "text", to: TO, body: "x" })).toMatchObject({ retry: false });
    expect(await dialog360("k".repeat(20), "production", f).send({ type: "text", to: TO, body: "x" })).toMatchObject({ retry: true });
  });

  it("lists templates through pages and reads body, buttons and named parameters", async () => {
    const page1 = {
      data: [
        {
          name: "a",
          language: "ar",
          status: "APPROVED",
          category: "MARKETING",
          components: [
            { type: "BODY", text: "{{1}}" },
            { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "سأحضر" }] },
          ],
        },
      ],
      paging: { cursors: { after: "C1" }, next: "https://next" },
    };
    const page2 = {
      data: [{ name: "b", language: "en", status: "REJECTED", category: "UTILITY", parameter_format: "NAMED", components: [] }],
      paging: { cursors: { after: "C2" } },
    };
    const { f, calls } = fakeFetch((c) => json(200, c.url.includes("after=C1") ? page2 : page1));
    const r = await dialog360("k".repeat(20), "production", f).listTemplates();
    expect(calls.map((c) => c.url)).toEqual([
      "https://waba-v2.360dialog.io/message_templates?limit=100",
      "https://waba-v2.360dialog.io/message_templates?limit=100&after=C1",
    ]);
    expect(r).toEqual({
      ok: true,
      templates: [
        {
          name: "a",
          language: "ar",
          status: "APPROVED",
          category: "MARKETING",
          body: "{{1}}",
          buttons: [{ type: "QUICK_REPLY", text: "سأحضر", url: undefined }],
          namedParams: false,
        },
        { name: "b", language: "en", status: "REJECTED", category: "UTILITY", body: "", buttons: [], namedParams: true },
      ],
    });
  });

  it("sets the webhook at the per-number address of each mode", async () => {
    const { f, calls } = fakeFetch(() => json(201, { url: "x" }));
    expect(await dialog360("k".repeat(20), "production", f).setWebhook("https://app.example/api/hooks/whatsapp/o/s")).toEqual({ ok: true });
    await dialog360("k".repeat(20), "sandbox", f).setWebhook("https://app.example/h");
    expect(calls.map((c) => c.url)).toEqual([
      `${DIALOG360.production.base}/v1/configs/webhook`,
      "https://waba-sandbox.360dialog.io/v1/configs/webhook",
    ]);
    expect(calls[0]!.body).toEqual({ url: "https://app.example/api/hooks/whatsapp/o/s" });
  });

  it("builds a plain text body", () => {
    expect(cloudApiBody({ type: "text", to: TO, body: "مرحبا" })).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: TO,
      type: "text",
      text: { body: "مرحبا", preview_url: true },
    });
  });
});

describe("fake adapters", () => {
  it("record what they would send and fail on the reserved test endings", async () => {
    const seen: unknown[] = [];
    const wa = fakeWhatsApp((p) => void seen.push(p));
    expect((await wa.send({ type: "text", to: TO, body: "x" })).ok).toBe(true);
    expect(await wa.send({ type: "text", to: "966520000599", body: "x" })).toEqual({ ok: false, retry: false, code: "131026" });
    expect(await wa.send({ type: "text", to: "966520000598", body: "x" })).toEqual({ ok: false, retry: true, code: "http_503" });
    expect(await wa.send({ type: "text", to: "966520000597", body: "x" })).toEqual({ ok: false, retry: false, code: "131049" });
    expect(await wa.send({ type: "text", to: "966520000596", body: "x" })).toEqual({ ok: false, retry: false, code: "131050" });
    expect(seen).toHaveLength(5);
    expect((await wa.listTemplates()).ok && FAKE_TEMPLATES.length).toBe(2);
    const mail = fakeEmail((p) => void seen.push(p));
    const r = await mail.send({
      to: "guest@example.com",
      brand: { name: "جهة", primary: "#123456" },
      letter: { subject: "s", lines: [], button: { label: "b", url: "u" }, after: [] },
    });
    expect(r.ok).toBe(true);
  });
});

describe("staging's guest mail guard", () => {
  const env = (rule?: string) => ({ GUEST_MAIL_ONLY_TO: rule }) as unknown as Env;
  it("lets only matching addresses through when set", () => {
    expect(mailAllowed(env("team+*@mail.example"), "team+inv1@mail.example")).toBe(true);
    expect(mailAllowed(env("team+*@mail.example"), "Team+X@Mail.Example")).toBe(true);
    expect(mailAllowed(env("team+*@mail.example"), "team@mail.example.evil.example")).toBe(false);
    expect(mailAllowed(env("team+*@mail.example"), "someone@mail.example")).toBe(false);
    expect(mailAllowed(env(undefined), "someone@mail.example")).toBe(true);
  });
});

describe("sending plan", () => {
  it("retries with growing delays up to five attempts", () => {
    expect(retryPlan(true, 1)).toEqual({ again: true, delaySeconds: 10 });
    expect(retryPlan(true, 3)).toEqual({ again: true, delaySeconds: 40 });
    expect(retryPlan(true, 5)).toEqual({ again: false });
    expect(retryPlan(false, 1)).toEqual({ again: false });
  });
  it("names the organisation first in a WhatsApp text", () => {
    const t = whatsappText(
      "جهة تجريبية",
      "الأستاذ ضيف",
      { nameAr: "حفل", startsOn: "2026-12-24", venue: "قاعة" },
      "https://app.example/a/T",
      "invitation",
    );
    expect(t.startsWith("جهة تجريبية تتشرف بدعوة الأستاذ ضيف لحضور حفل يوم 2026-12-24 في قاعة.")).toBe(true);
    expect(t).toContain("https://app.example/a/T");
  });
});

describe("secrets", () => {
  const secret = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i * 7)));
  it("seal and open a provider key for one organisation only", async () => {
    const sealed = await seal(secret, "provider-key-value", "org_a");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("provider-key-value");
    expect(await unseal(secret, sealed, "org_a")).toBe("provider-key-value");
    await expect(unseal(secret, sealed, "org_b")).rejects.toThrow();
    const other = btoa(String.fromCharCode(...new Uint8Array(32).fill(1)));
    await expect(unseal(other, sealed, "org_a")).rejects.toThrow();
  });
  it("refuse a key that is not 32 bytes", async () => {
    await expect(seal(btoa("short"), "x", "o")).rejects.toThrow("channel_secret_invalid");
  });
  it("make URL-safe random tokens and compare hashes in constant time", async () => {
    const a = randomToken(24);
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(randomToken(24)).not.toBe(a);
    const h = await sha256Hex(a);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(sameSecret(h, await sha256Hex(a))).toBe(true);
    expect(sameSecret(h, await sha256Hex(a + "x"))).toBe(false);
    expect(sameSecret("ab", "abc")).toBe(false);
  });
});
