import { describe, expect, it } from "vitest";
import {
  addressName,
  answerPatch,
  buttonId,
  can,
  checkTemplate,
  emailKey,
  isStopWord,
  nextState,
  parseButtonId,
  parseReply,
  parseWebhook,
  scrubUrl,
  templateComponents,
  waNumber,
  type TemplateInfo,
} from "../src/index.ts";

const LOCAL = "0525234567";
const WA = "966525234567";
const REF = "r_abcdefghijklmnop";

describe("invitation permissions", () => {
  it("admins connect senders; admins and managers send; coordinators read states only; clients nothing", () => {
    expect(can("admin", "channel.manage")).toBe(true);
    expect(can("manager", "channel.manage")).toBe(false);
    expect(can("admin", "invite.send")).toBe(true);
    expect(can("manager", "invite.send")).toBe(true);
    expect(can("coordinator", "invite.send")).toBe(false);
    expect(can("coordinator", "message.read")).toBe(true);
    for (const a of ["channel.manage", "invite.send", "message.read"] as const) expect(can("client", a)).toBe(false);
  });
});

describe("WhatsApp numbers", () => {
  it("reads Saudi numbers in every common form as 966 and the mobile digits", () => {
    for (const p of [LOCAL, "+966525234567", "00966525234567", "966 52 523 4567", "525234567", "٠٥٢٥٢٣٤٥٦٧", "+966 0525234567", WA]) {
      expect(waNumber(p)).toBe(WA);
    }
  });
  it("keeps other countries' numbers without the plus", () => {
    expect(waNumber("+44 20 7946 0000")).toBe("442079460000");
    expect(waNumber("442079460000")).toBe("442079460000");
  });
  it("refuses what is not a number", () => {
    expect(waNumber("")).toBeNull();
    expect(waNumber("12")).toBeNull();
    expect(waNumber("abc")).toBeNull();
    expect(waNumber(null)).toBeNull();
  });
  it("keys emails in lower case and refuses broken ones", () => {
    expect(emailKey(" Guest@Example.COM ")).toBe("guest@example.com");
    expect(emailKey("not-an-email")).toBeNull();
  });
});

describe("reading replies", () => {
  it("reads the two answers in Arabic and English, with or without hamza and punctuation", () => {
    for (const t of ["سأحضر", "ساحضر", "سأحضر!", " حاضر ", "سأحضر 👍", "Attend"]) expect(parseReply(t)).toBe("attend");
    for (const t of ["أعتذر", "اعتذر", "أعتذر.", "لن أحضر", "decline"]) expect(parseReply(t)).toBe("decline");
  });
  it("never guesses: anything but a known whole reply goes to a caller", () => {
    for (const t of ["نعم", "لا", "سأحضر إن شاء الله ومعي اثنان", "من أنتم؟", "ok", "", "   "]) expect(parseReply(t)).toBe("unclear");
  });
  it("knows the stop words", () => {
    for (const t of ["إيقاف", "ايقاف الرسائل", "إيقاف الرسائل", "توقف", "STOP", "Unsubscribe", "إلغاء الاشتراك"]) {
      expect(isStopWord(t)).toBe(true);
      expect(parseReply(t)).toBe("stop");
    }
    expect(isStopWord("لا تتوقف")).toBe(false);
  });
});

describe("button ids", () => {
  it("carry the meaning and an opaque reference, nothing else", () => {
    const id = buttonId("attend", REF);
    expect(id).toBe(`p1:a:${REF}`);
    expect(parseButtonId(id)).toEqual({ meaning: "attend", ref: REF });
    expect(parseButtonId(buttonId("decline", REF))).toEqual({ meaning: "decline", ref: REF });
    expect(parseButtonId(buttonId("stop", REF))).toEqual({ meaning: "stop", ref: REF });
  });
  it("refuse anything else", () => {
    expect(() => buttonId("attend", LOCAL.slice(0, 5))).toThrow();
    for (const x of ["", "a:" + REF, "p1:x:" + REF, "p1:a:short", `p1:a:${REF};drop`, null]) expect(parseButtonId(x)).toBeNull();
  });
});

describe("answers", () => {
  it("attending confirms and keeps every other field", () => {
    expect(answerPatch({ status: "not_called", seats: 3 }, "attend", null, 3)).toEqual({ ok: true, patch: { status: "confirmed" } });
  });
  it("attending may lower the seats within what was offered", () => {
    expect(answerPatch({ status: "no_answer", seats: 3 }, "attend", 2, 3)).toEqual({ ok: true, patch: { status: "confirmed", seats: 2 } });
    expect(answerPatch({ status: "no_answer", seats: 3 }, "attend", 4, 3)).toEqual({ ok: false, error: "seats_out_of_range" });
    expect(answerPatch({ status: "no_answer", seats: 3 }, "attend", 0, 3)).toEqual({ ok: false, error: "seats_out_of_range" });
    expect(answerPatch({ status: "no_answer", seats: 3 }, "attend", 1.5, 3)).toEqual({ ok: false, error: "seats_out_of_range" });
  });
  it("declining changes the status only", () => {
    expect(answerPatch({ status: "confirmed", seats: 4 }, "decline", 2, 4)).toEqual({ ok: true, patch: { status: "declined" } });
  });
  it("the same answer twice changes nothing", () => {
    expect(answerPatch({ status: "confirmed", seats: 2 }, "attend", 2, 3)).toEqual({ ok: true, patch: {} });
    expect(answerPatch({ status: "declined", seats: 2 }, "decline", null, 3)).toEqual({ ok: true, patch: {} });
  });
});

describe("message states", () => {
  it("move forward only", () => {
    expect(nextState("sent", "delivered")).toBe("delivered");
    expect(nextState("read", "delivered")).toBe("read");
    expect(nextState("answered", "read")).toBe("answered");
    expect(nextState("delivered", "failed")).toBe("delivered");
    expect(nextState("sent", "failed")).toBe("failed");
    expect(nextState("failed", "delivered")).toBe("delivered");
  });
});

describe("templates", () => {
  const positional: TemplateInfo = {
    name: "event_invitation",
    language: "ar",
    status: "APPROVED",
    category: "MARKETING",
    body: "تتشرف الجهة بدعوة {{1}} لحضور {{2}}. للرد: {{3}}",
    buttons: [
      { type: "QUICK_REPLY", text: "سأحضر" },
      { type: "QUICK_REPLY", text: "أعتذر" },
      { type: "QUICK_REPLY", text: "إيقاف الرسائل" },
    ],
    namedParams: false,
  };
  const values = {
    guestName: addressName("الأستاذ", "ضيف تجريبي"),
    eventName: "حفل تجريبي",
    answerUrl: "https://app.example/a/TOKEN",
    token: "TOKEN",
  };

  it("fills the body by position: guest name, event name, answer link", () => {
    expect(checkTemplate(positional)).toEqual({ ok: true });
    const c = templateComponents(positional, values, REF);
    expect(c[0]).toEqual({
      type: "body",
      parameters: [
        { type: "text", text: "الأستاذ ضيف تجريبي" },
        { type: "text", text: "حفل تجريبي" },
        { type: "text", text: "https://app.example/a/TOKEN" },
      ],
    });
  });
  it("gives each quick reply its meaning and the message's reference", () => {
    const c = templateComponents(positional, values, REF);
    expect(c.slice(1)).toEqual([
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: `p1:a:${REF}` }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: `p1:d:${REF}` }] },
      { type: "button", sub_type: "quick_reply", index: "2", parameters: [{ type: "payload", payload: `p1:s:${REF}` }] },
    ]);
  });
  it("fills named placeholders and a link button's token", () => {
    const named: TemplateInfo = {
      ...positional,
      namedParams: true,
      body: "مرحبا {{guest_name}}، ندعوك إلى {{event_name}}",
      buttons: [{ type: "URL", text: "الرد", url: "https://app.example/a/{{1}}" }],
    };
    expect(checkTemplate(named)).toEqual({ ok: true });
    expect(templateComponents(named, values, REF)).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", parameter_name: "guest_name", text: "الأستاذ ضيف تجريبي" },
          { type: "text", parameter_name: "event_name", text: "حفل تجريبي" },
        ],
      },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "TOKEN" }] },
    ]);
  });
  it("refuses templates that are not approved or ask for values Protocol does not have", () => {
    expect(checkTemplate({ ...positional, status: "PENDING" })).toEqual({ ok: false, error: "template_not_approved" });
    expect(checkTemplate({ ...positional, body: "{{1}} {{4}}" })).toEqual({ ok: false, error: "template_params_unsupported" });
    expect(checkTemplate({ ...positional, namedParams: true, body: "{{guest_phone}}" })).toEqual({
      ok: false,
      error: "template_params_unsupported",
    });
  });
  it("a template with no placeholders sends no body parameters", () => {
    expect(templateComponents({ ...positional, body: "دعوة", buttons: [] }, values, REF)).toEqual([]);
  });
});

describe("error reports", () => {
  it("drop answer tokens and the webhook secret from addresses", () => {
    expect(scrubUrl("https://app.example/a/TOKEN123?stop=1")).toBe("https://app.example/a/:token");
    expect(scrubUrl("/api/answer/TOKEN123/stop")).toBe("/api/answer/:token/stop");
    expect(scrubUrl("/api/hooks/whatsapp/org_x/SECRET")).toBe("/api/hooks/whatsapp/org_x/:secret");
  });
});

describe("the provider's webhook", () => {
  const wrap = (value: unknown) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value }] }],
  });

  it("reads an interactive button reply", () => {
    const ev = parseWebhook(
      wrap({
        messages: [
          {
            from: WA,
            id: "wamid.in1",
            timestamp: "1764900000",
            type: "interactive",
            context: { id: "wamid.out1" },
            interactive: { type: "button_reply", button_reply: { id: `p1:a:${REF}`, title: "سأحضر" } },
          },
        ],
      }),
    );
    expect(ev).toEqual([
      {
        kind: "button",
        providerId: "wamid.in1",
        from: WA,
        payload: `p1:a:${REF}`,
        text: "سأحضر",
        contextId: "wamid.out1",
        at: 1764900000000,
      },
    ]);
  });
  it("reads a template's quick reply", () => {
    const [ev] = parseWebhook(
      wrap({
        messages: [
          { from: WA, id: "wamid.in2", timestamp: "1764900000", type: "button", button: { payload: `p1:d:${REF}`, text: "أعتذر" } },
        ],
      }),
    );
    expect(ev).toMatchObject({ kind: "button", payload: `p1:d:${REF}`, text: "أعتذر", contextId: null });
  });
  it("reads free text and statuses with their error code only", () => {
    const ev = parseWebhook(
      wrap({
        messages: [{ from: WA, id: "wamid.in3", timestamp: "1764900000", type: "text", text: { body: "من أنتم؟" } }],
        statuses: [
          { id: "wamid.out1", status: "delivered", timestamp: "1764900001", recipient_id: WA },
          {
            id: "wamid.out2",
            status: "failed",
            timestamp: "1764900002",
            recipient_id: WA,
            errors: [{ code: 131026, title: "Message undeliverable", message: "details" }],
          },
          { id: "wamid.out3", status: "deleted" },
        ],
      }),
    );
    expect(ev).toEqual([
      { kind: "status", providerId: "wamid.out1", state: "delivered", at: 1764900001000, errorCode: null },
      { kind: "status", providerId: "wamid.out2", state: "failed", at: 1764900002000, errorCode: "131026" },
      { kind: "text", providerId: "wamid.in3", from: WA, text: "من أنتم؟", contextId: null, at: 1764900000000 },
    ]);
  });
  it("reads the flat shape and ignores junk", () => {
    expect(parseWebhook({ statuses: [{ id: "x", status: "read", timestamp: 1 }] })).toEqual([
      { kind: "status", providerId: "x", state: "read", at: 1000, errorCode: null },
    ]);
    expect(parseWebhook(null)).toEqual([]);
    expect(parseWebhook({ entry: "x" })).toEqual([]);
    expect(parseWebhook(wrap({ messages: [{ id: "m", from: WA, type: "image", image: {} }] }), 5)).toEqual([
      { kind: "other", providerId: "m", from: WA, contextId: null, at: 5 },
    ]);
  });
});
