import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// lib/webhooks.ts imports the database module, which only needs a URL to be
// present when it is loaded. Nothing in this file runs a query; the URL
// points at a closed port so a query by mistake fails at once.
vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://unit:unit@127.0.0.1:1/unit";
});

import {
  classifyIpAddress,
  isAddressAllowed,
  isPublicHttpUrl,
  loopbackTargetsAllowed,
} from "@/lib/security";
import {
  BlockedDestinationError,
  resolveAllowedAddresses,
  safeRequest,
  type HostResolver,
} from "@/lib/webhooks";

// api-auth finding 22 (webhook target checked by host name only) and seed
// finding 5 (no way to receive a webhook on the developer machine).

const PRODUCTION = { NODE_ENV: "production" };
const DEV = { NODE_ENV: "development" };
const DEV_LOOPBACK = { NODE_ENV: "development", WEBHOOK_ALLOW_LOOPBACK: "1" };

describe("classifyIpAddress", () => {
  it("knows public addresses", () => {
    for (const a of ["93.184.216.34", "8.8.8.8", "2606:2800:220:1:248:1893:25c8:1946"]) {
      expect(classifyIpAddress(a), a).toBe("public");
    }
  });

  it("knows loopback in both families", () => {
    for (const a of ["127.0.0.1", "127.255.255.254", "::1", "0:0:0:0:0:0:0:1"]) {
      expect(classifyIpAddress(a), a).toBe("loopback");
    }
  });

  it("treats private, link-local, metadata, CGNAT, multicast and reserved ranges as private", () => {
    const addresses = [
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "192.0.2.1",
      "198.18.0.1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "ff02::1",
      "2001:db8::1",
    ];
    for (const a of addresses) expect(classifyIpAddress(a), a).toBe("private");
  });

  it("looks inside IPv6 forms that carry an IPv4 address", () => {
    expect(classifyIpAddress("::ffff:127.0.0.1")).toBe("loopback");
    expect(classifyIpAddress("::ffff:7f00:1")).toBe("loopback");
    expect(classifyIpAddress("::ffff:10.0.0.1")).toBe("private");
    expect(classifyIpAddress("::ffff:169.254.169.254")).toBe("private");
    expect(classifyIpAddress("::127.0.0.1")).toBe("loopback");
    expect(classifyIpAddress("64:ff9b::7f00:1")).toBe("loopback");
    expect(classifyIpAddress("64:ff9b::a00:1")).toBe("private");
    expect(classifyIpAddress("2002:7f00:1::1")).toBe("loopback");
    expect(classifyIpAddress("2002:c0a8:101::1")).toBe("private");
    expect(classifyIpAddress("::ffff:93.184.216.34")).toBe("public");
  });

  it("treats anything that is no address as private", () => {
    for (const a of ["", "localhost", "example.com", "1.2.3", "::gggg"]) {
      expect(classifyIpAddress(a), a).toBe("private");
    }
  });
});

describe("the development allowance for loopback targets", () => {
  it("is off by default", () => {
    expect(loopbackTargetsAllowed(DEV)).toBe(false);
    expect(loopbackTargetsAllowed({})).toBe(false);
  });

  it("can be switched on outside production", () => {
    expect(loopbackTargetsAllowed(DEV_LOOPBACK)).toBe(true);
    expect(loopbackTargetsAllowed({ NODE_ENV: "test", WEBHOOK_ALLOW_LOOPBACK: "true" })).toBe(true);
  });

  it("cannot be switched on in a production build", () => {
    expect(loopbackTargetsAllowed({ NODE_ENV: "production", WEBHOOK_ALLOW_LOOPBACK: "1" })).toBe(false);
    expect(loopbackTargetsAllowed({ NODE_ENV: "production", WEBHOOK_ALLOW_LOOPBACK: "true" })).toBe(false);
  });

  it("never opens private ranges other than loopback", () => {
    expect(isAddressAllowed("127.0.0.1", DEV_LOOPBACK)).toBe(true);
    expect(isAddressAllowed("::1", DEV_LOOPBACK)).toBe(true);
    for (const a of ["10.0.0.1", "192.168.1.1", "169.254.169.254", "fe80::1"]) {
      expect(isAddressAllowed(a, DEV_LOOPBACK), a).toBe(false);
    }
  });
});

describe("isPublicHttpUrl", () => {
  it("accepts https to a public host", () => {
    expect(isPublicHttpUrl("https://hooks.example.com/platzeo", PRODUCTION).ok).toBe(true);
    expect(isPublicHttpUrl("https://93.184.216.34/hook", PRODUCTION).ok).toBe(true);
  });

  it("refuses plain http to anything but an allowed loopback target", () => {
    expect(isPublicHttpUrl("http://hooks.example.com/platzeo", PRODUCTION)).toEqual({ ok: false, reason: "https_required" });
    expect(isPublicHttpUrl("http://hooks.example.com/platzeo", DEV)).toEqual({ ok: false, reason: "https_required" });
    expect(isPublicHttpUrl("http://hooks.example.com/platzeo", DEV_LOOPBACK)).toEqual({ ok: false, reason: "https_required" });
  });

  it("refuses every spelling of a loopback or private address", () => {
    const urls = [
      "https://127.0.0.1/hook",
      "https://[::1]/hook",
      "https://[::ffff:127.0.0.1]/hook",
      "https://[::ffff:7f00:1]/hook",
      "https://2130706433/hook", // 127.0.0.1 as one decimal number
      "https://0x7f.0.0.1/hook",
      "https://017700000001/hook",
      "https://127.1/hook",
      "https://10.0.0.5/hook",
      "https://192.168.0.10/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[fe80::1]/hook",
      "https://[fd00::1]/hook",
      "https://0.0.0.0/hook",
    ];
    for (const url of urls) {
      expect(isPublicHttpUrl(url, PRODUCTION), url).toEqual({ ok: false, reason: "private_ip" });
      expect(isPublicHttpUrl(url, DEV), url).toEqual({ ok: false, reason: "private_ip" });
    }
  });

  it("refuses names that only exist on a local network", () => {
    for (const host of ["localhost", "api.localhost", "printer.local", "db.internal", "nas.lan", "router.home.arpa", "intranet"]) {
      expect(isPublicHttpUrl(`https://${host}/hook`, PRODUCTION), host).toEqual({ ok: false, reason: "private_host" });
    }
  });

  it("refuses other schemes and credentials in the URL", () => {
    expect(isPublicHttpUrl("ftp://example.com/x", PRODUCTION).reason).toBe("scheme_not_allowed");
    expect(isPublicHttpUrl("file:///etc/passwd", PRODUCTION).reason).toBe("scheme_not_allowed");
    expect(isPublicHttpUrl("https://user:pass@example.com/x", PRODUCTION).reason).toBe("credentials_in_url");
    expect(isPublicHttpUrl("not a url", PRODUCTION).reason).toBe("invalid_url");
  });

  it("with the development allowance lets http to loopback through, and nothing else", () => {
    expect(isPublicHttpUrl("http://127.0.0.1:3999/hook", DEV_LOOPBACK).ok).toBe(true);
    expect(isPublicHttpUrl("http://localhost:3999/hook", DEV_LOOPBACK).ok).toBe(true);
    expect(isPublicHttpUrl("http://[::1]:3999/hook", DEV_LOOPBACK).ok).toBe(true);
    expect(isPublicHttpUrl("http://192.168.0.10/hook", DEV_LOOPBACK).ok).toBe(false);
    expect(isPublicHttpUrl("http://169.254.169.254/", DEV_LOOPBACK).ok).toBe(false);
  });

  it("ignores the allowance in a production build", () => {
    const env = { NODE_ENV: "production", WEBHOOK_ALLOW_LOOPBACK: "1" };
    expect(isPublicHttpUrl("http://127.0.0.1:3999/hook", env).ok).toBe(false);
    expect(isPublicHttpUrl("http://localhost:3999/hook", env).ok).toBe(false);
    expect(isPublicHttpUrl("https://127.0.0.1/hook", env).ok).toBe(false);
  });
});

describe("resolveAllowedAddresses", () => {
  const answers = (...addresses: string[]): HostResolver => async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

  it("returns the addresses of a public name", async () => {
    const out = await resolveAllowedAddresses("hooks.example.com", answers("93.184.216.34"), PRODUCTION);
    expect(out).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });

  it("refuses a public name that resolves to a private address", async () => {
    for (const address of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "::ffff:127.0.0.1"]) {
      await expect(
        resolveAllowedAddresses("rebind.example.com", answers(address), PRODUCTION),
        address,
      ).rejects.toThrow(new BlockedDestinationError("private_ip"));
    }
  });

  it("refuses the whole name when one of several records is private", async () => {
    await expect(
      resolveAllowedAddresses("mixed.example.com", answers("93.184.216.34", "127.0.0.1"), PRODUCTION),
    ).rejects.toThrow("private_ip");
  });

  it("refuses a name that does not resolve", async () => {
    const failing: HostResolver = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(resolveAllowedAddresses("gone.example.com", failing, PRODUCTION)).rejects.toThrow("dns_lookup_failed");
    await expect(resolveAllowedAddresses("empty.example.com", answers(), PRODUCTION)).rejects.toThrow("dns_lookup_failed");
  });
});

describe("safeRequest", () => {
  let server: Server;
  let port: number;
  let connections = 0;
  const seen: { method?: string; url?: string; host?: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, host: req.headers.host, body });
        if (req.url === "/redirect") {
          res.writeHead(302, { location: `http://127.0.0.1:${port}/internal` });
          return res.end();
        }
        if (req.url === "/large") {
          res.writeHead(200);
          return res.end("x".repeat(200_000));
        }
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("received");
      });
    });
    server.on("connection", () => connections++);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("delivers to a loopback receiver when the development allowance is on", async () => {
    const res = await safeRequest(`http://127.0.0.1:${port}/hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"event":"reservation.created"}',
      env: DEV_LOOPBACK,
    });
    expect(res).toEqual({ status: 200, text: "received" });
    expect(seen.at(-1)).toMatchObject({ method: "POST", url: "/hook", body: '{"event":"reservation.created"}' });
  });

  it("refuses the same target without the allowance and never opens a connection", async () => {
    const before = connections;
    await expect(safeRequest(`http://127.0.0.1:${port}/hook`, { env: DEV })).rejects.toThrow(BlockedDestinationError);
    await expect(
      safeRequest(`http://127.0.0.1:${port}/hook`, { env: { NODE_ENV: "production", WEBHOOK_ALLOW_LOOPBACK: "1" } }),
    ).rejects.toThrow(BlockedDestinationError);
    await expect(safeRequest(`https://[::ffff:127.0.0.1]:${port}/hook`, { env: PRODUCTION })).rejects.toThrow("private_ip");
    expect(connections).toBe(before);
  });

  it("refuses a public name whose address is private, without connecting", async () => {
    const before = connections;
    const resolver = vi.fn<HostResolver>(async () => [{ address: "127.0.0.1", family: 4 }]);
    await expect(
      safeRequest(`https://rebind.platzeo-test.example:${port}/hook`, { resolver, env: PRODUCTION }),
    ).rejects.toThrow("private_ip");
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(connections).toBe(before);
  });

  it("connects to the address it checked and asks the resolver only once", async () => {
    // The name does not exist in DNS. The request can only arrive if the
    // socket used the address the resolver returned instead of looking the
    // name up again, which is what stops DNS rebinding.
    const resolver = vi.fn<HostResolver>(async () => [{ address: "127.0.0.1", family: 4 }]);
    const res = await safeRequest(`http://pinned.localhost:${port}/pinned`, { resolver, env: DEV_LOOPBACK });
    expect(res.status).toBe(200);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toMatchObject({ url: "/pinned", host: `pinned.localhost:${port}` });
  });

  it("does not follow a redirect", async () => {
    const before = seen.length;
    const res = await safeRequest(`http://127.0.0.1:${port}/redirect`, { env: DEV_LOOPBACK });
    expect(res.status).toBe(302);
    expect(seen.slice(before).map((r) => r.url)).toEqual(["/redirect"]);
  });

  it("reads at most 16 kB of the answer", async () => {
    const res = await safeRequest(`http://127.0.0.1:${port}/large`, { env: DEV_LOOPBACK });
    expect(res.status).toBe(200);
    expect(res.text.length).toBe(16 * 1024);
  });

  it("gives up after the timeout", async () => {
    const slow = createServer(() => {
      /* never answers */
    });
    await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const slowPort = (slow.address() as AddressInfo).port;
    await expect(
      safeRequest(`http://127.0.0.1:${slowPort}/`, { env: DEV_LOOPBACK, timeoutMs: 200 }),
    ).rejects.toThrow("timeout");
    slow.closeAllConnections();
    await new Promise((resolve) => slow.close(resolve));
  });
});
