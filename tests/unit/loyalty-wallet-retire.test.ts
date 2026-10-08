import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// LF-04: deleting a guest in the admin awaits retireWalletPassesOfGuest
// before the loyalty cards go. It must be a no-op without Google Wallet
// credentials (no query, no request) and must never fail or hold up the
// delete when Google is set up but does not answer.

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
vi.mock("@/lib/db", () => ({ db: fake.db }));

const upsert = vi.hoisted(() => vi.fn());
vi.mock("@/lib/loyalty/google-pass", () => ({ upsertLoyaltyObject: upsert }));

import { WALLET_RETIRE_DEADLINE_MS, retireWalletPassesOfGuest } from "@/lib/loyalty/wallet-retire";

const GUEST = "b4f0a0f3-5e1a-4b9a-9c8d-2d4a7b7e0e11";
const KEYS = ["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL", "GOOGLE_WALLET_SERVICE_ACCOUNT_KEY"] as const;

const cardRow = (n: number, inWallet = true) => ({
  card: {
    id: `card-${n}`,
    cardNumber: `HAFES0-000${n}-ABCD`,
    qrToken: `token-${n}`,
    stampCount: 3,
    pointsBalance: 0,
    expiresAt: null,
    googleObjectId: inWallet ? `issuer.card_${n}` : null,
  },
  program: {
    googleClassId: "issuer.platzeo_hafes0",
    mode: "stamp",
    stampsRequired: 10,
    rewardTitle: "Kaffee",
    unitNameSingular: null,
    unitNamePlural: null,
  },
  guest: { firstName: "Erika", lastName: "Muster" },
});

function configure(on: boolean) {
  for (const key of KEYS) {
    if (on) process.env[key] = "set-for-the-test";
    else process.env[key] = "";
  }
}

const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const fetchSpy = vi.fn(() => Promise.reject(new Error("no request may leave a unit test")));

beforeEach(() => {
  fake.reset();
  upsert.mockReset();
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("retireWalletPassesOfGuest (LF-04)", () => {
  it("does nothing without Google Wallet credentials: no query, no request", async () => {
    configure(false);
    fake.answer([cardRow(1)]);
    await expect(retireWalletPassesOfGuest(GUEST)).resolves.toBe(0);
    expect(fake.calls()).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("treats credentials that are only blanks as missing", async () => {
    for (const key of KEYS) process.env[key] = "   ";
    await expect(retireWalletPassesOfGuest(GUEST)).resolves.toBe(0);
    expect(fake.calls()).toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("sets the pass of every card that is in a wallet inactive, without the guest's name", async () => {
    configure(true);
    fake.answer([cardRow(1), cardRow(2, false)]);
    upsert.mockResolvedValue("issuer.card_1");
    await expect(retireWalletPassesOfGuest(GUEST)).resolves.toBe(1);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0]).toMatchObject({ cardId: "card-1", status: "blocked", guestName: "" });
  });

  it("does not throw when Google refuses, and goes on with the next card", async () => {
    configure(true);
    fake.answer([cardRow(1), cardRow(2)]);
    upsert.mockRejectedValueOnce(new Error("Google Wallet 503")).mockResolvedValueOnce("issuer.card_2");
    await expect(retireWalletPassesOfGuest(GUEST)).resolves.toBe(1);
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it("does not throw when the cards cannot be read", async () => {
    configure(true);
    const broken = vi.spyOn(fake.db, "select").mockImplementation(() => {
      throw new Error("connection lost");
    });
    await expect(retireWalletPassesOfGuest(GUEST)).resolves.toBe(0);
    broken.mockRestore();
  });

  it("stops waiting after the deadline when Google never answers", async () => {
    configure(true);
    vi.useFakeTimers();
    fake.answer([cardRow(1)]);
    upsert.mockReturnValue(new Promise(() => {}));
    let settled: number | undefined;
    void retireWalletPassesOfGuest(GUEST).then((n) => {
      settled = n;
    });
    await vi.advanceTimersByTimeAsync(WALLET_RETIRE_DEADLINE_MS - 1);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2);
    expect(settled).toBe(0);
    expect(WALLET_RETIRE_DEADLINE_MS).toBeLessThanOrEqual(15_000);
  });
});
