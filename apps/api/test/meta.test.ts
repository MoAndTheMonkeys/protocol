import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buttonId, platformTemplate, platformTemplateComponents } from "@protocol/domain";
import { META_GRAPH_VERSION, metaChallenge, metaCloud, metaSignature, verifyMetaSignature } from "../src/channels/meta.ts";
import { platformChannel, platformFakeAllowed } from "../src/channels/platform.ts";
import type { Env } from "../src/env.ts";
import { fakeFetch, json, REF, TO } from "./fakeFetch.ts";

const PHONE_ID = "106540352242922";
const WABA_ID = "102290129340398";
const TOKEN = "EAAtest-system-user-token";

const ok = (id = "wamid.HBgLtest") =>
  json(200, { messaging_product: "whatsapp", contacts: [{ input: TO, wa_id: TO }], messages: [{ id }] });
const metaError = (status: number, code: number) =>
  json(status, {
    error: {
      message: `(#${code}) words that may quote a guest`,
      type: "OAuthException",
      code,
      error_data: { messaging_product: "whatsapp", details: "x" },
      fbtrace_id: "Atest",
    },
  });

describe("Meta Cloud API: sending", () => {
  it("posts a shared template to graph.facebook.com/<version>/<phone id>/messages with a Bearer token", async () => {
    const { f, calls } = fakeFetch(() => ok("wamid.template1"));
    const wa = metaCloud({ token: TOKEN, phoneId: PHONE_ID, wabaId: WABA_ID }, f);
    const t = platformTemplate("protocol_invitation", "ar")!;
    const components = platformTemplateComponents(
      t,
      { orgNameAr: "جهة تجريبية", orgNameEn: null, eventName: "حفل تجريبي", startsOn: "2026-12-31", venue: "قاعة", token: "tok_1" },
      REF,
    );
    const r = await wa.send({ type: "template", to: TO, name: t.name, language: t.language, components });
    expect(r).toEqual({ ok: true, providerMessageId: "wamid.template1" });
    expect(calls).toHaveLength(1);
    expect(META_GRAPH_VERSION).toBe("v27.0");
    expect(calls[0]!.url).toBe(`https://graph.facebook.com/v27.0/${PHONE_ID}/messages`);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.headers["content-type"]).toBe("application/json");
    expect(calls[0]!.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: TO,
      type: "template",
      template: {
        name: "protocol_invitation",
        language: { code: "ar" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "جهة تجريبية" },
              { type: "text", text: "حفل تجريبي" },
              { type: "text", text: "31 ديسمبر 2026" },
              { type: "text", text: "قاعة" },
            ],
          },
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: buttonId("attend", REF) }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: buttonId("decline", REF) }] },
          { type: "button", sub_type: "quick_reply", index: "2", parameters: [{ type: "payload", payload: buttonId("stop", REF) }] },
          { type: "button", sub_type: "url", index: "3", parameters: [{ type: "text", text: "tok_1" }] },
        ],
      },
    });
  });

  it("sends reply buttons inside the 24-hour window in Meta's interactive shape and limits", async () => {
    const { f, calls } = fakeFetch(() => ok());
    const wa = metaCloud({ token: TOKEN, phoneId: PHONE_ID }, f);
    await wa.send({
      type: "buttons",
      to: TO,
      body: "ب".repeat(1100),
      footer: "ف".repeat(80),
      buttons: [
        { id: buttonId("attend", REF), title: "سأحضر وأكثر من عشرين حرفا" },
        { id: buttonId("decline", REF), title: "أعتذر" },
      ],
    });
    const body = calls[0]!.body as {
      type: string;
      interactive: {
        type: string;
        body: { text: string };
        footer: { text: string };
        action: { buttons: { type: string; reply: { id: string; title: string } }[] };
      };
    };
    expect(body.type).toBe("interactive");
    expect(body.interactive.type).toBe("button");
    expect(body.interactive.body.text).toHaveLength(1024);
    expect(body.interactive.footer.text).toHaveLength(60);
    expect(body.interactive.action.buttons[0]).toEqual({
      type: "reply",
      reply: { id: buttonId("attend", REF), title: "سأحضر وأكثر من عشرين حرفا".slice(0, 20) },
    });
  });

  it("keeps Meta's error code only, and retries only what time cures", async () => {
    const cases: [number, number, boolean, string][] = [
      [400, 131047, false, "outside the 24-hour window: a template is needed"],
      [400, 131026, false, "not a WhatsApp number"],
      [400, 131049, false, "held back for this guest: no retry within 24 hours"],
      [400, 131050, false, "the guest turned marketing messages off"],
      [400, 132001, false, "template missing or not approved"],
      [400, 132015, false, "template paused"],
      [401, 190, false, "token expired"],
      [429, 130429, true, "throughput"],
      [400, 131056, true, "pair rate limit"],
      [500, 1, true, "server error"],
    ];
    for (const [status, code, retry, meaning] of cases) {
      const { f } = fakeFetch(() => metaError(status, code));
      const r = await metaCloud({ token: TOKEN, phoneId: PHONE_ID }, f).send({ type: "text", to: TO, body: "x" });
      expect(r, meaning).toEqual({ ok: false, retry, code: String(code) });
    }
    const timeout = (async () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect(await metaCloud({ token: TOKEN, phoneId: PHONE_ID }, timeout).send({ type: "text", to: TO, body: "x" })).toEqual({
      ok: false,
      retry: true,
      code: "timeout",
    });
    const { f: noId } = fakeFetch(() => json(200, { messaging_product: "whatsapp" }));
    expect(await metaCloud({ token: TOKEN, phoneId: PHONE_ID }, noId).send({ type: "text", to: TO, body: "x" })).toEqual({
      ok: false,
      retry: false,
      code: "no_message_id",
    });
  });
});

describe("Meta Cloud API: templates", () => {
  it("lists from the WhatsApp Business Account with fields, limit and the after cursor", async () => {
    let page = 0;
    const { f, calls } = fakeFetch(() => {
      page++;
      return page === 1
        ? json(200, {
            data: [
              {
                name: "protocol_invitation",
                language: "ar",
                status: "APPROVED",
                category: "MARKETING",
                parameter_format: "POSITIONAL",
                components: [
                  { type: "BODY", text: "تتشرف {{1}} ..." },
                  {
                    type: "BUTTONS",
                    buttons: [
                      { type: "QUICK_REPLY", text: "سأحضر" },
                      { type: "URL", text: "الرد", url: "https://x.example/a/{{1}}" },
                    ],
                  },
                ],
                id: "1",
              },
            ],
            paging: { cursors: { before: "b1", after: "a1" }, next: "https://graph.facebook.com/next" },
          })
        : json(200, {
            data: [{ name: "protocol_reminder", language: "en", status: "PAUSED", category: "MARKETING", components: [], id: "2" }],
            paging: { cursors: { before: "b2", after: "a2" } },
          });
    });
    const r = await metaCloud({ token: TOKEN, phoneId: PHONE_ID, wabaId: WABA_ID }, f).listTemplates();
    expect(calls.map((c) => c.url)).toEqual([
      `https://graph.facebook.com/v27.0/${WABA_ID}/message_templates?fields=name,language,status,category,components,parameter_format&limit=100`,
      `https://graph.facebook.com/v27.0/${WABA_ID}/message_templates?fields=name,language,status,category,components,parameter_format&limit=100&after=a1`,
    ]);
    expect(calls.every((c) => c.method === "GET" && c.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(r.ok && r.templates.map((t) => [t.name, t.language, t.status])).toEqual([
      ["protocol_invitation", "ar", "APPROVED"],
      ["protocol_reminder", "en", "PAUSED"],
    ]);
    expect(r.ok && r.templates[0]!.buttons).toEqual([
      { type: "QUICK_REPLY", text: "سأحضر", url: undefined },
      { type: "URL", text: "الرد", url: "https://x.example/a/{{1}}" },
    ]);
  });

  it("needs the account id, and never moves the webhook from a request", async () => {
    const { f, calls } = fakeFetch(() => ok());
    const wa = metaCloud({ token: TOKEN, phoneId: PHONE_ID }, f);
    expect(await wa.listTemplates()).toEqual({ ok: false, code: "waba_id_missing" });
    expect(await wa.setWebhook("https://example.test/hook")).toEqual({ ok: false, code: "set_in_meta_app" });
    expect(calls).toHaveLength(0);
  });
});

describe("Meta webhooks", () => {
  const SECRET = "app-secret-for-tests";
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: WABA_ID, changes: [{ field: "messages", value: { statuses: [{ id: "wamid.1", status: "delivered" }] } }] }],
  });

  it("accepts X-Hub-Signature-256 = sha256=HMAC-SHA256(app secret, the exact body)", async () => {
    const header = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    expect(await metaSignature(SECRET, body)).toBe(header);
    expect(await verifyMetaSignature(SECRET, body, header)).toBe(true);
    expect(await verifyMetaSignature(SECRET, body, header.toUpperCase().replace("SHA256=", "sha256="))).toBe(true);
  });

  it("refuses a changed body, another secret, a missing or malformed header", async () => {
    const header = await metaSignature(SECRET, body);
    expect(await verifyMetaSignature(SECRET, body + " ", header)).toBe(false);
    expect(await verifyMetaSignature("another-secret", body, header)).toBe(false);
    expect(await verifyMetaSignature(SECRET, body, null)).toBe(false);
    expect(await verifyMetaSignature(SECRET, body, header.replace("sha256=", "sha1="))).toBe(false);
    expect(await verifyMetaSignature(SECRET, body, "sha256=abc")).toBe(false);
    expect(await verifyMetaSignature("", body, header)).toBe(false);
  });

  it("answers the GET check with hub.challenge only for hub.mode=subscribe and the right token", () => {
    expect(metaChallenge({ mode: "subscribe", token: "verify-me-please", challenge: "1158201444" }, "verify-me-please")).toBe("1158201444");
    expect(metaChallenge({ mode: "subscribe", token: "wrong-token-here", challenge: "1158201444" }, "verify-me-please")).toBeNull();
    expect(metaChallenge({ mode: "unsubscribe", token: "verify-me-please", challenge: "1158201444" }, "verify-me-please")).toBeNull();
    expect(metaChallenge({ mode: "subscribe", token: "verify-me-please", challenge: "" }, "verify-me-please")).toBeNull();
    expect(metaChallenge({ mode: "subscribe", token: "verify-me-please", challenge: "1158201444" }, undefined)).toBeNull();
  });
});

describe("the shared sender's configuration", () => {
  const base = { BETTER_AUTH_URL: "https://protocol.example.test", WHATSAPP_PLATFORM_VERIFY_TOKEN: "verify-token-123" } as Env;
  const db = {} as never;

  it("honours the fake provider only on a loopback address", () => {
    expect(platformFakeAllowed({ BETTER_AUTH_URL: "http://127.0.0.1:8901" })).toBe(true);
    expect(platformFakeAllowed({ BETTER_AUTH_URL: "http://localhost:8901/" })).toBe(true);
    expect(platformFakeAllowed({ BETTER_AUTH_URL: "https://staging-guests.example.test" })).toBe(false);
    expect(platformChannel({ ...base, WHATSAPP_PLATFORM_PROVIDER: "fake" }, db, "org_x")).toBeNull();
    expect(
      platformChannel({ ...base, BETTER_AUTH_URL: "http://127.0.0.1:8901", WHATSAPP_PLATFORM_PROVIDER: "fake" }, db, "org_x")?.provider,
    ).toBe("platform:fake");
  });

  it("names the provider a message records, and needs every Meta secret", () => {
    const meta = {
      ...base,
      WHATSAPP_PLATFORM_PROVIDER: "meta",
      WHATSAPP_PLATFORM_KEY: "k".repeat(20),
      WHATSAPP_PLATFORM_PHONE_ID: PHONE_ID,
      WHATSAPP_PLATFORM_APP_SECRET: "s".repeat(16),
    };
    expect(platformChannel(meta, db, "org_x")?.provider).toBe("platform:meta");
    expect(platformChannel({ ...meta, WHATSAPP_PLATFORM_APP_SECRET: undefined }, db, "org_x")).toBeNull();
    expect(
      platformChannel({ ...base, WHATSAPP_PLATFORM_PROVIDER: "360dialog", WHATSAPP_PLATFORM_KEY: "k".repeat(20) }, db, "org_x")?.provider,
    ).toBe("platform:360dialog");
  });
});
