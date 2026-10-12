import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MF-01 (owner's decision 2026-10-12): a loyalty card goes to Google only
// when the guest taps "Zu Google Wallet hinzufügen". Creating a card (staff
// or the guest's own sign-up) and stamping it must not call the Google
// Wallet API for a card that is not at Google; the tap still sends the card
// and answers with Google's save link. A card the guest has saved keeps
// getting its new balance.

const fake = await vi.hoisted(async () => (await import("../helpers/fake-db")).fakeDb());
vi.mock("@/lib/db", () => ({ db: fake.db }));

const google = vi.hoisted(() => ({
  isGoogleWalletConfigured: vi.fn(() => true),
  upsertLoyaltyClass: vi.fn(),
  upsertLoyaltyObject: vi.fn(),
  buildSaveUrl: vi.fn(),
}));
vi.mock("@/lib/loyalty/google-pass", () => google);

vi.mock("@/lib/webhooks", () => ({ dispatchWebhook: vi.fn() }));
vi.mock("@/lib/events", () => ({
  recordEvent: vi.fn(async () => undefined),
  change: vi.fn(() => []),
  touched: vi.fn(() => []),
  shortGuestName: vi.fn(() => "Erika M."),
}));

const walletPage = vi.hoisted(() => ({
  loadWalletCard: vi.fn(),
  walletLinkOfOldSlug: vi.fn(async () => null),
  walletRefusal: vi.fn(() => null),
  walletFailedPage: vi.fn(() => new Response("failed", { status: 502 })),
}));
vi.mock("@/lib/loyalty/wallet-page", () => walletPage);

import { issueCard } from "@/lib/loyalty/issuance";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { GET as googleSave } from "@/app/api/[slug]/loyalty/cards/[id]/google-save/route";

const KEYS = ["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL", "GOOGLE_WALLET_SERVICE_ACCOUNT_KEY"] as const;
const saved = Object.fromEntries([...KEYS, "APPLE_WALLET_CERT_DIR"].map((k) => [k, process.env[k]]));
const fetchSpy = vi.fn(() => Promise.reject(new Error("no request may leave a unit test")));

const RESTAURANT = "8a0c3c55-7a4e-4c39-9a51-0d0b8a6f6d01";
const program = {
  id: "prog-1",
  restaurantId: RESTAURANT,
  slug: "hafes0",
  active: true,
  mode: "stamp",
  stampsRequired: 10,
  welcomeBonus: 0,
  expiryMonths: null,
  cardSequence: 0,
  rewardTitle: "Kaffee",
  rewardDescription: null,
  terms: null,
  primaryColor: null,
  logoUrl: null,
  googleClassId: null as string | null,
  unitNameSingular: null,
  unitNamePlural: null,
};
const guest = { id: "guest-1", restaurantId: RESTAURANT, firstName: "Erika", lastName: "Muster", email: "erika@example.test", accountId: null };
const card = (googleObjectId: string | null) => ({
  id: "card-1",
  programId: program.id,
  guestId: guest.id,
  cardNumber: "HAFES0-0001-ABCD",
  qrToken: "token-1",
  stampCount: 3,
  pointsBalance: 0,
  status: "active",
  expiresAt: null,
  googleObjectId,
});
const restaurant = { id: RESTAURANT, name: "Hafen", primaryColor: null, logoUrl: null };
/** The row syncGoogleWallet reads (card joined with programme, restaurant, guest). */
const syncRow = (googleObjectId: string | null, classId: string | null = null) => ({
  card: card(googleObjectId),
  program: { ...program, googleClassId: classId },
  restaurant,
  guest,
});

/** Lets fire-and-forget work started by the call under test run to its end. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Queue the answers issueCard needs to create a new card, plus the row a Google sync would read. */
function answerNewCard() {
  fake.answer(
    [program], // programme
    [], // verified guest account
    [], // guest
    [guest], // inserted guest
    [], // existing card
    [{ cardSequence: 1 }], // card number
    [card(null)], // inserted card
    [syncRow(null)], // what a Google sync after the insert would read
  );
}

function googleCalls() {
  return google.upsertLoyaltyClass.mock.calls.length + google.upsertLoyaltyObject.mock.calls.length;
}

beforeEach(() => {
  fake.reset();
  for (const fn of [google.upsertLoyaltyClass, google.upsertLoyaltyObject, google.buildSaveUrl]) fn.mockReset();
  google.upsertLoyaltyClass.mockResolvedValue("issuer.platzeo_hafes0");
  google.upsertLoyaltyObject.mockResolvedValue("issuer.card_1");
  google.buildSaveUrl.mockResolvedValue("https://pay.google.com/gp/v/save/signed-jwt");
  for (const key of KEYS) process.env[key] = "set-for-the-test";
  delete process.env.APPLE_WALLET_CERT_DIR;
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Google Wallet only on the guest's tap (MF-01)", () => {
  it("sends nothing to Google when staff issue a card", async () => {
    answerNewCard();
    const issued = await issueCard({
      restaurantId: RESTAURANT,
      email: guest.email,
      firstName: "Erika",
      lastName: "Muster",
      consent: true,
      by: { kind: "staff" } as never,
    });
    await settle();
    expect(issued.created).toBe(true);
    expect(googleCalls()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends nothing to Google when the guest signs up for a card", async () => {
    answerNewCard();
    const issued = await issueCard({
      restaurantId: RESTAURANT,
      email: guest.email,
      firstName: "Erika",
      lastName: "Muster",
      consent: true,
      by: "guest",
    });
    await settle();
    expect(issued.created).toBe(true);
    expect(googleCalls()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends nothing to Google when a card that is not at Google gets a stamp", async () => {
    fake.answer([], [syncRow(null)]); // updatedAt bump, then the sync's read
    await markCardUpdatedAndNotify("card-1");
    await settle();
    expect(googleCalls()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("brings a card the guest has saved at Google up to date after a stamp", async () => {
    fake.answer([], [syncRow("issuer.card_1", "issuer.platzeo_hafes0")]);
    await markCardUpdatedAndNotify("card-1");
    await settle();
    expect(google.upsertLoyaltyClass).not.toHaveBeenCalled();
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);
    expect(google.upsertLoyaltyObject.mock.calls[0][0]).toMatchObject({ cardId: "card-1", stampCount: 3 });
  });

  it("sends the card on the tap and answers with Google's save link", async () => {
    walletPage.loadWalletCard.mockResolvedValue({
      row: { card: card(null), program },
      lang: "de",
      themeMode: null,
    });
    fake.answer(
      [syncRow(null)], // the sync's read
      [], // class id stored on the programme
      [], // object id stored on the card
      [{ googleObjectId: "issuer.card_1" }],
      [{ googleClassId: "issuer.platzeo_hafes0" }],
    );
    const res = await googleSave(new Request("http://hafen.localhost/api/hafes0/loyalty/cards/card-1/google-save"), {
      params: Promise.resolve({ slug: "hafes0", id: "card-1" }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://pay.google.com/gp/v/save/signed-jwt");
    expect(google.upsertLoyaltyClass).toHaveBeenCalledTimes(1);
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);
    expect(google.upsertLoyaltyObject.mock.calls[0][0]).toMatchObject({ cardId: "card-1", guestName: "Erika Muster" });
    expect(google.buildSaveUrl).toHaveBeenCalledWith("issuer.card_1", "issuer.platzeo_hafes0");
  });
});
