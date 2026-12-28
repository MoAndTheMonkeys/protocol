import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { consentWording, type Guest } from "@protocol/domain";

vi.hoisted(function drawEveryScreenAsAnEnglishBrowserWould() {
  (globalThis as { window?: unknown }).window ??= globalThis;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (k === "protocol:lang" ? "en" : null),
    setItem: () => undefined,
  };
});
const { ConsentBox } = await import("../src/pages/invites/compose.tsx");
const { GuestMessages } = await import("../src/pages/invites/parts.tsx");

const ARABIC = /[؀-ۿ]/;

describe("every sentence a person must agree to is in the screen's language", () => {
  it("an English screen shows the consent sentence in English, naming the organisation, though the server's wording is Arabic", () => {
    const html = renderToStaticMarkup(
      <ConsentBox
        consent={{ wording: consentWording("Sample Organisation"), organisationName: "Sample Organisation", consent: null }}
        checked={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain("I confirm that");
    expect(html).toContain("Sample Organisation");
    expect(html).not.toMatch(ARABIC);
  });
});

const guest: Guest = {
  id: "g1",
  eventId: "e1",
  honorific: null,
  name: "Sample Guest",
  position: null,
  entity: null,
  phone: "0520990001",
  email: null,
  typeId: null,
  status: "not_called",
  sessionId: null,
  seats: 1,
  stars: 0,
  notes: null,
  answerVia: null,
  details: {},
  version: 1,
  deleted: false,
  updatedAt: 1,
  updatedByName: null,
  needsCall: true,
};

const drawMessages = (readOnly: boolean, oldLink = false) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
      <GuestMessages
        g={guest}
        list={[]}
        replies={[]}
        stopped={false}
        oldLink={oldLink}
        needsCallAt={1700}
        role="admin"
        readOnly={readOnly}
        onSend={() => undefined}
        onClear={() => undefined}
        onRevoked={() => undefined}
        onOldLinkStopped={async () => undefined}
      />
    </QueryClientProvider>,
  );

describe("a closed or archived event offers no invitation write", () => {
  it("a guest who needs a call shows the mark, but no «Followed up» or send button, on a read-only event", () => {
    const open = drawMessages(false);
    expect(open).toContain("Needs a call");
    expect(open).toContain("Followed up");
    const closed = drawMessages(true);
    expect(closed).toContain("Needs a call");
    expect(closed).not.toContain("Followed up");
    expect(closed).not.toContain("<button");
  });
});

describe("a link that went to a number since corrected", () => {
  it("offers to stop it and send a new one, and on a read-only event only to stop it", () => {
    expect(drawMessages(false)).not.toContain("old link");
    expect(drawMessages(false, true)).toContain("Stop the old link and send a new one");
    const closed = drawMessages(true, true);
    expect(closed).toContain("Stop the old link");
    expect(closed).not.toContain("send a new one");
  });
});
