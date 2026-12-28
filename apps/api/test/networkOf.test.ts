import { describe, expect, it } from "vitest";
import { networkOf } from "../src/ratelimit.ts";

describe("limits count one home or office network as one caller", () => {
  it("keeps an IPv4 address whole", () => {
    expect(networkOf("198.51.100.7")).toBe("198.51.100.7");
    expect(networkOf("::ffff:198.51.100.7")).toBe("::ffff:198.51.100.7");
  });
  it("counts every address of one IPv6 /64 together, however it is written", () => {
    const same = ["2001:db8:1:2::1", "2001:db8:1:2:ffff:1:2:3", "2001:0db8:0001:0002::", "2001:DB8:1:2:0:0:0:9"];
    expect(new Set(same.map(networkOf))).toEqual(new Set(["2001:db8:1:2"]));
    expect(networkOf("2001:db8:1:3::1")).not.toBe(networkOf(same[0]));
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0");
  });
  it("counts callers without an address together", () => {
    expect(networkOf(undefined)).toBe("unknown");
  });
});
