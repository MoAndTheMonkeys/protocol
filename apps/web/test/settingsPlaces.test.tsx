import { describe, expect, it, vi } from "vitest";
import { ROLES, type Role } from "@protocol/domain";

vi.hoisted(() => {
  const page = globalThis as { window?: unknown; addEventListener?: unknown };
  page.window ??= globalThis;
  page.addEventListener ??= () => undefined;
});
const { isActive, settingsLink, settingsPlaces } = await import("../src/lib/menu.ts");
const { routeFor } = await import("../src/routes.tsx");

const ids = (role: Role) => settingsPlaces(role).map((p) => p.id);

describe("the places in Settings", () => {
  it.each(ROLES)("%s: every place offered has an open page, a name and what it changes", (role) => {
    const places = settingsPlaces(role);
    expect(places.filter((p) => !routeFor(p.href, role))).toEqual([]);
    expect(places.filter((p) => !p.label || !p.changes)).toEqual([]);
  });
  it("offers the organisation's own places to its admin only", () => {
    expect(ids("admin")).toEqual(
      expect.arrayContaining([
        "setup",
        "users",
        "channels",
        "statuses",
        "categories",
        "details",
        "kinds",
        "information",
        "sessions",
        "uses",
      ]),
    );
    for (const role of ROLES.filter((r) => r !== "admin")) expect(ids(role)).not.toEqual(expect.arrayContaining(["users"]));
    expect(ids("door")).toEqual([]);
  });
  it("keeps Settings lit in the menu and the dock on every one of them", () => {
    expect(settingsPlaces("admin").filter((p) => !isActive(settingsLink(), p.href))).toEqual([]);
  });
});
