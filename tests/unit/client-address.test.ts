import { describe, expect, it } from "vitest";
import {
  clientIp,
  isClientAddressKnown,
  normaliseClientAddress,
  rateLimit,
  trustedProxyHops,
} from "@/lib/security";

// api-auth finding 24 and TT-024: the address a rate limit is keyed on must
// be the one our own proxy saw, not a value the client wrote into the header.

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://localhost/api/booking/x/reserve", { method: "POST", headers });
}

const ONE_PROXY = { TRUSTED_PROXY_HOPS: "1" };

describe("trustedProxyHops", () => {
  it("is one proxy unless configured otherwise", () => {
    expect(trustedProxyHops({})).toBe(1);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: "" })).toBe(1);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: "2" })).toBe(2);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: "0" })).toBe(0);
  });

  it("falls back to one for values that make no sense", () => {
    for (const raw of ["-1", "1.5", "many", "999"]) {
      expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: raw }), raw).toBe(1);
    }
  });
});

describe("clientIp behind one proxy", () => {
  it("takes the entry the proxy appended, which is the last one", () => {
    const req = requestWith({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" });
    expect(clientIp(req, ONE_PROXY)).toBe("203.0.113.9");
  });

  it("gives the same key whatever the client puts in front", () => {
    const keys = new Set<string>();
    for (let i = 1; i <= 50; i++) {
      const req = requestWith({ "x-forwarded-for": `198.51.100.${i}, 10.0.0.${i}, 203.0.113.9` });
      keys.add(clientIp(req, ONE_PROXY));
    }
    expect([...keys]).toEqual(["203.0.113.9"]);
  });

  it("so a rotating first value no longer buys a fresh bucket", () => {
    const key = `test:${Math.random()}`;
    const results: boolean[] = [];
    for (let i = 1; i <= 12; i++) {
      const req = requestWith({ "x-forwarded-for": `198.51.100.${i}, 203.0.113.9` });
      results.push(rateLimit(`${key}:${clientIp(req, ONE_PROXY)}`, 10, 60_000).ok);
    }
    expect(results.slice(0, 10).every(Boolean)).toBe(true);
    expect(results.slice(10)).toEqual([false, false]);
  });

  it("accepts a single value, as the proxy sends it for a client without the header", () => {
    expect(clientIp(requestWith({ "x-forwarded-for": "203.0.113.9" }), ONE_PROXY)).toBe("203.0.113.9");
  });

  it("uses X-Real-IP when there is no X-Forwarded-For", () => {
    expect(clientIp(requestWith({ "x-real-ip": "203.0.113.9" }), ONE_PROXY)).toBe("203.0.113.9");
  });

  it("puts requests without any header into one shared bucket", () => {
    expect(clientIp(requestWith({}), ONE_PROXY)).toBe("unknown");
  });

  it("does not use text that is no address as a key", () => {
    expect(clientIp(requestWith({ "x-forwarded-for": "'; drop table rate_limits; --" }), ONE_PROXY)).toBe("invalid");
    expect(clientIp(requestWith({ "x-forwarded-for": "a".repeat(5000) }), ONE_PROXY)).toBe("invalid");
  });
});

describe("clientIp with another number of proxies", () => {
  it("with two proxies takes the second entry from the right", () => {
    const req = requestWith({ "x-forwarded-for": "198.51.100.7, 203.0.113.9, 10.0.0.2" });
    expect(clientIp(req, { TRUSTED_PROXY_HOPS: "2" })).toBe("203.0.113.9");
  });

  it("with no proxy believes no header at all", () => {
    const req = requestWith({ "x-forwarded-for": "203.0.113.9", "x-real-ip": "203.0.113.9" });
    expect(clientIp(req, { TRUSTED_PROXY_HOPS: "0" })).toBe("direct");
  });

  it("takes the leftmost entry when the list is shorter than the proxy chain", () => {
    const req = requestWith({ "x-forwarded-for": "203.0.113.9" });
    expect(clientIp(req, { TRUSTED_PROXY_HOPS: "3" })).toBe("203.0.113.9");
  });
});

describe("normaliseClientAddress", () => {
  it("keeps IPv4 and drops a port", () => {
    expect(normaliseClientAddress(" 203.0.113.9 ")).toBe("203.0.113.9");
    expect(normaliseClientAddress("203.0.113.9:51234")).toBe("203.0.113.9");
  });

  it("cuts IPv6 to its /64, so one line cannot rotate through its own addresses", () => {
    const a = normaliseClientAddress("2001:db8:aaaa:bbbb:1:2:3:4");
    const b = normaliseClientAddress("2001:db8:aaaa:bbbb:ffff:ffff:ffff:ffff");
    const other = normaliseClientAddress("2001:db8:aaaa:cccc::1");
    expect(a).toBe("2001:db8:aaaa:bbbb::/64");
    expect(b).toBe(a);
    expect(other).not.toBe(a);
  });

  it("reads bracketed IPv6 and IPv4 wrapped in IPv6", () => {
    expect(normaliseClientAddress("[2001:db8::1]:443")).toBe("2001:db8:0:0::/64");
    expect(normaliseClientAddress("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  it("answers invalid for anything else", () => {
    for (const value of ["", "unknown", "localhost", "999.1.1.1", "1.2.3", "<script>"]) {
      expect(normaliseClientAddress(value), value).toBe("invalid");
    }
  });

  it("calls every spelling of loopback local, not an address", () => {
    for (const value of ["127.0.0.1", "127.0.0.1:51234", "127.8.9.10", "::1", "[::1]:3000", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1"]) {
      expect(normaliseClientAddress(value), value).toBe("local");
    }
  });
});

// Found on the shared dev server: Next fills in X-Forwarded-For with the
// peer address when no proxy did, so a browser on the same machine arrives
// as ::1. Cut to its /64 that became the key "0:0:0:0::/64", one bucket for
// every local browser and script, and the staff login counted them together.
describe("requests from the same machine", () => {
  it("are local, whichever header carries the loopback address", () => {
    expect(clientIp(requestWith({ "x-forwarded-for": "::1" }), ONE_PROXY)).toBe("local");
    expect(clientIp(requestWith({ "x-forwarded-for": "127.0.0.1" }), ONE_PROXY)).toBe("local");
    expect(clientIp(requestWith({ "x-real-ip": "::1" }), ONE_PROXY)).toBe("local");
    expect(clientIp(requestWith({ "x-forwarded-for": "198.51.100.7, ::1" }), ONE_PROXY)).toBe("local");
  });

  it("still yield the client when the proxy on this machine names one", () => {
    expect(clientIp(requestWith({ "x-forwarded-for": "::1, 203.0.113.9" }), ONE_PROXY)).toBe("203.0.113.9");
  });
});

describe("isClientAddressKnown", () => {
  it("is true for an address", () => {
    expect(isClientAddressKnown("203.0.113.9")).toBe(true);
    expect(isClientAddressKnown("2001:db8:aaaa:bbbb::/64")).toBe(true);
  });

  it("is false for the keys that many clients share", () => {
    for (const key of ["unknown", "local", "invalid", "direct"]) {
      expect(isClientAddressKnown(key), key).toBe(false);
    }
  });

  it("is false for whatever clientIp returns without a usable address", () => {
    expect(isClientAddressKnown(clientIp(requestWith({}), ONE_PROXY))).toBe(false);
    expect(isClientAddressKnown(clientIp(requestWith({ "x-forwarded-for": "::1" }), ONE_PROXY))).toBe(false);
    expect(isClientAddressKnown(clientIp(requestWith({ "x-forwarded-for": "nonsense" }), ONE_PROXY))).toBe(false);
    expect(isClientAddressKnown(clientIp(requestWith({ "x-forwarded-for": "203.0.113.9" }), { TRUSTED_PROXY_HOPS: "0" }))).toBe(false);
  });
});
