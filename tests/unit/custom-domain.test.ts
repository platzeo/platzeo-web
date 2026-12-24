import { describe, expect, it, vi } from "vitest";

// The database of `servedNames`: every query waits until the test answers it.
const database = vi.hoisted(() => {
  const queries: { resolve: (rows: unknown[]) => void; reject: (err: Error) => void }[] = [];
  const chain: Record<string, unknown> = {};
  for (const step of ["from", "innerJoin", "leftJoin"]) chain[step] = () => chain;
  chain.where = () => new Promise((resolve, reject) => queries.push({ resolve, reject }));
  const db = { select: () => chain, execute: async () => [], transaction: (run: (tx: unknown) => unknown) => run(db) };
  return { db, queries };
});
vi.mock("@/lib/db", () => ({ db: database.db }));

import { servedNames } from "@/lib/custom-domain/active";
import { foreignSite, guestApiPath, type ServedName } from "@/lib/custom-domain/hosts";
import { parseDomainName } from "@/lib/custom-domain/name";
import { afterCertificate, afterDnsCheck, LOST_AFTER_MS, mailDue, SILENT_AFTER_MS, troubleOf, type DomainFacts } from "@/lib/custom-domain/state";
import { isPlatzeoHost } from "@/lib/platform/own-hosts";
import { safeRedirectTarget } from "@/lib/safe-redirect";

const names = new Map<string, ServedName>([
  ["reservierung.alte-muehle.de", { slug: "alte-muehle", serves: true }],
  ["gasthaus-linde.de", { slug: "linde", serves: true }],
  ["tisch.rebstock.de", { slug: "rebstock", serves: false }],
]);

describe("whose name a Host header is", () => {
  it.each([
    ["reservierung.alte-muehle.de", { kind: "restaurant", slug: "alte-muehle" }],
    ["Reservierung.ALTE-MUEHLE.de", { kind: "restaurant", slug: "alte-muehle" }],
    ["reservierung.alte-muehle.de:8443", { kind: "restaurant", slug: "alte-muehle" }],
    ["reservierung.alte-muehle.de.", { kind: "restaurant", slug: "alte-muehle" }],
    // Another restaurant's name leads to that restaurant, never to this one.
    ["gasthaus-linde.de", { kind: "restaurant", slug: "linde" }],
    ["www.gasthaus-linde.de", { kind: "moved", slug: "linde", name: "gasthaus-linde.de" }],
    // Given up: to the platzeo address.
    ["tisch.rebstock.de", { kind: "moved", slug: "rebstock", name: null }],
    ["www.tisch.rebstock.de", { kind: "moved", slug: "rebstock", name: null }],
    // The first label used to be taken for a slug, whatever came after it.
    ["alte-muehle.evil.example", { kind: "unknown" }],
    ["alte-muehle.de", { kind: "unknown" }],
    ["x.reservierung.alte-muehle.de", { kind: "unknown" }],
    ["", { kind: "unknown" }],
  ])("%s", (host, site) => {
    expect(foreignSite(host, names)).toEqual(site);
  });

  it.each(["platzeo.de", "WWW.platzeo.de", "alte-muehle.platzeo.de", "oauth.platzeo.de", "x.platzeo.rbm.systems", "localhost"])(
    "%s is Platzeo's own",
    (host) => expect(isPlatzeoHost(host)).toBe(true),
  );
  it.each(["platzeo.de.evil.example", "evilplatzeo.de"])("%s is not", (host) => expect(isPlatzeoHost(host)).toBe(false));

  it("opens the guest API of this restaurant only", () => {
    expect(guestApiPath("/api/booking/linde/reserve", "linde")).toBe(true);
    expect(guestApiPath("/api/linde/loyalty/cards", "linde")).toBe(true);
    for (const path of [
      "/api/booking/linde-2/reserve",
      "/api/booking",
      "/api/rebstock/loyalty/cards",
      "/api/auth/session",
      "/api/admin/me",
      "/api/my/auth/login",
      "/api/v1/restaurants",
    ]) {
      expect(guestApiPath(path, "linde"), path).toBe(false);
    }
  });

  it("is no target after a login", () => {
    expect(safeRedirectTarget("https://reservierung.alte-muehle.de/", "https://www.platzeo.de", { allowSiblingHosts: true })).toBeNull();
  });
});

describe("the name a restaurant enters", () => {
  it.each([
    [" https://Reservierung.Alte-Muehle.de/tisch?x=1 ", "reservierung.alte-muehle.de"],
    ["www.gasthaus-linde.de.", "www.gasthaus-linde.de"],
    ["tisch.müller.de", "tisch.xn--mller-kva.de"],
  ])("takes %s", (typed, name) => expect(parseDomainName(typed)).toEqual({ ok: true, name }));
  it.each(["", "alte-muehle", "192.0.2.1", "a b.de", "gast@alte-muehle.de", "-x.de", "x..de", null, "a.de%00.evil.de"])(
    "refuses %s",
    (typed) => expect(parseDomainName(typed)).toEqual({ ok: false, code: "INVALID" }),
  );
  it.each(["platzeo.de", "linde.platzeo.de", "https://WWW.Platzeo.de/", "x.localhost"])("keeps %s to Platzeo", (typed) =>
    expect(parseDomainName(typed)).toEqual({ ok: false, code: "RESERVED" }),
  );
});

describe("the way of a name", () => {
  const now = new Date();
  const later = (ms: number) => new Date(now.getTime() + ms);
  const waiting: DomainFacts = {
    state: "waiting",
    needsTxt: false,
    withWww: false,
    problem: null,
    detail: null,
    lostAt: null,
    silentSince: null,
    silentMailAt: null,
    expiresAt: null,
    certificateMailAt: null,
    failures: 0,
    retryAt: null,
  };
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const issued = { ok: true, expiresAt: later(90 * DAY) } as const;
  const ours = { kind: "ours", withWww: false } as const;

  it("needs DNS first, then the certificate", () => {
    expect(afterCertificate(waiting, issued, now).state).toBe("waiting");
    const pointing = afterDnsCheck(waiting, ours, now);
    expect(pointing.state).toBe("certificate");
    expect(afterCertificate(pointing, issued, now).state).toBe("active");
    // One address that is not ours is not enough.
    expect(afterDnsCheck(pointing, { kind: "mixed", found: "203.0.113.9" }, now)).toMatchObject({ state: "waiting", problem: "mixed" });
  });

  it("takes an active name off after a day elsewhere, not for a DNS server that is away", () => {
    const active: DomainFacts = { ...waiting, state: "active" };
    const lost = afterDnsCheck(active, { kind: "missing" }, now);
    expect(lost).toMatchObject({ state: "active", lostAt: now });
    expect(afterDnsCheck(lost, { kind: "missing" }, later(LOST_AFTER_MS - 1)).state).toBe("active");
    expect(afterDnsCheck(lost, { kind: "missing" }, later(LOST_AFTER_MS)).state).toBe("waiting");
    expect(afterDnsCheck(lost, { kind: "unknown" }, later(2 * LOST_AFTER_MS)).state).toBe("active");
    expect(afterDnsCheck(lost, ours, later(LOST_AFTER_MS))).toMatchObject({ state: "active", lostAt: null });
  });

  it("gets no new links once its DNS servers have been silent for three hours, and one mail after a day", () => {
    const active: DomainFacts = { ...waiting, state: "active", expiresAt: later(90 * DAY) };
    const silent = afterDnsCheck(active, { kind: "silent" }, now);
    expect(troubleOf(silent, later(SILENT_AFTER_MS - 1))).toBeNull();
    const still = afterDnsCheck(silent, { kind: "silent" }, later(SILENT_AFTER_MS));
    expect(troubleOf(still, later(SILENT_AFTER_MS))).toBe("silent");
    expect(mailDue(silent, still, later(DAY - 1))).toBeNull();
    expect(mailDue(silent, still, later(DAY))).toBe("silent");
    expect(mailDue(still, { ...still, silentMailAt: later(DAY) }, later(2 * DAY))).toBeNull();
    // It stays active, and one answer ends it.
    expect(afterDnsCheck(still, { kind: "silent" }, later(30 * DAY)).state).toBe("active");
    expect(troubleOf(afterDnsCheck(still, ours, later(4 * HOUR)), later(4 * HOUR))).toBeNull();
  });

  it("gets no new links in the last week of a certificate that is not renewed", () => {
    const active: DomainFacts = { ...waiting, state: "active", expiresAt: later(30 * DAY) };
    const failing = afterCertificate(active, { ok: false, error: "CAA record prevents issuance" }, now);
    expect(failing).toMatchObject({ state: "active", problem: "caa", failures: 1, retryAt: later(HOUR / 4) });
    expect(troubleOf(failing, later(22 * DAY))).toBeNull();
    expect(troubleOf(failing, later(24 * DAY))).toBe("certificate");
    expect(mailDue(failing, failing, later(24 * DAY))).toBe("certificate");
    // A renewal that only comes late is nobody's business.
    expect(troubleOf(active, later(24 * DAY))).toBeNull();
    expect(troubleOf(active, later(30 * DAY))).toBe("expired");
    expect(afterDnsCheck(failing, ours, later(31 * DAY))).toMatchObject({ state: "certificate", problem: "caa" });
    expect(afterCertificate(failing, { ok: true, expiresAt: later(120 * DAY) }, later(25 * DAY))).toMatchObject({
      state: "active",
      problem: null,
      failures: 0,
      retryAt: null,
    });
  });
});

describe("reading the served names", () => {
  it("runs one query however many ask, and serves the old copy until the new one is there", async () => {
    vi.useFakeTimers();
    try {
      const first = Promise.all([servedNames(), servedNames(), servedNames()]);
      await vi.advanceTimersByTimeAsync(0);
      expect(database.queries).toHaveLength(1);
      database.queries[0].resolve([]);
      const [names] = await first;

      // Too old, and the database is slow: nobody waits, nobody asks twice.
      await vi.advanceTimersByTimeAsync(31_000);
      expect(await Promise.all([servedNames(), servedNames()])).toEqual([names, names]);
      expect(await servedNames()).toBe(names);
      expect(database.queries).toHaveLength(2);
      // And away: the old copy stays.
      database.queries[1].reject(new Error("away"));
      await vi.advanceTimersByTimeAsync(0);
      expect(await servedNames()).toBe(names);
    } finally {
      vi.useRealTimers();
    }
  });
});
