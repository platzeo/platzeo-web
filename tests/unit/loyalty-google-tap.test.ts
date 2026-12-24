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
vi.mock("@/lib/loyalty/wallet-page", async (original) => ({ ...(await original<object>()), ...walletPage }));

// Reads the names from the database, whose answers are queued above.
vi.mock("@/lib/custom-domain/active", () => ({ guestOrigin: async (slug: string) => `http://${slug}.localhost` }));

// The one-time use of a google-save token is a row in rate_limits; here a set.
const spent = vi.hoisted(() => new Set<string>());
vi.mock("@/lib/api-rate-limit", () => ({
  rateLimitDb: vi.fn(async (key: string) => {
    if (spent.has(key)) return { ok: false, retryAfter: 60 };
    spent.add(key);
    return { ok: true, retryAfter: 0 };
  }),
}));

import { issueCard } from "@/lib/loyalty/issuance";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { GET as googleSave, POST as googleSavePost } from "@/app/api/[slug]/loyalty/cards/[id]/google-save/route";
import { issueGoogleSaveToken } from "@/lib/loyalty/google-save-token";

const KEYS = ["GOOGLE_WALLET_ISSUER_ID", "GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL", "GOOGLE_WALLET_SERVICE_ACCOUNT_KEY"] as const;
const saved = Object.fromEntries([...KEYS, "APPLE_WALLET_CERT_DIR", "AUTH_SECRET"].map((k) => [k, process.env[k]]));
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
  process.env.AUTH_SECRET = "secret-for-the-test";
  spent.clear();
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

  /** The card the wallet route finds, and the database answers a send to Google reads and writes. */
  function answerTap() {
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
  }
  const base = "http://hafen.localhost/api/hafes0/loyalty/cards/card-1/google-save";
  const ctx = () => ({ params: Promise.resolve({ slug: "hafes0", id: "card-1" }) });
  const open = (url: string) => googleSave(new Request(url), ctx());
  const tap = (token: unknown) =>
    googleSavePost(
      new Request(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }),
      ctx(),
    );
  /** The token the page's button posts, read from the page's script. */
  const tokenOf = (html: string) => html.match(/"token":"([^"]+)"/)?.[1];
  /** Every address a crawler could follow on the page. */
  const linksOf = (html: string) => [...html.matchAll(/(?:href|src|action)="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

  it("sends nothing to Google on any GET, with or without a token, and shows the button (S3CI-01, S3CJ-01)", async () => {
    answerTap();
    // A GET with a genuine, unused token, as the old button's link carried
    // it and as a scanner following that link sent it: nothing goes out.
    const valid = issueGoogleSaveToken("card-1")!;
    const sent = await open(`${base}?go=${encodeURIComponent(valid)}`);
    await settle();
    expect(googleCalls()).toBe(0);
    expect(sent.status).toBe(200);

    // What a mail scanner does with the mailed link: a plain GET.
    const res = await open(base);
    await settle();
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Karte in Google Wallet speichern");
    // The button is a script-driven button with a token, not a link.
    expect(html).toMatch(/<button type="button" class="badge"/);
    const token = tokenOf(html)!;
    expect(token).toBeTruthy();
    expect(html).not.toMatch(/<a [^>]*google-save/);

    // A scanner that follows every link and image of that page, and one
    // that puts the button's token into the address as the old button did.
    for (const link of linksOf(html)) await open(new URL(link, base).toString());
    await open(`${base}?go=${encodeURIComponent(token)}&token=${encodeURIComponent(token)}`);
    await settle();
    expect(googleCalls()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(google.buildSaveUrl).not.toHaveBeenCalled();

    // The button of that page posts the token: now the card goes to Google.
    const tapped = await tap(token);
    expect(tapped.status).toBe(200);
    expect(await tapped.json()).toEqual({ url: "https://pay.google.com/gp/v/save/signed-jwt" });
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);
  });

  it("sends the card on the tap's post and answers with Google's save address", async () => {
    answerTap();
    const token = issueGoogleSaveToken("card-1")!;
    const res = await tap(token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://pay.google.com/gp/v/save/signed-jwt" });
    expect(google.upsertLoyaltyClass).toHaveBeenCalledTimes(1);
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);
    expect(google.upsertLoyaltyObject.mock.calls[0][0]).toMatchObject({ cardId: "card-1", guestName: "Erika Muster" });
    expect(google.buildSaveUrl).toHaveBeenCalledWith("issuer.card_1", "issuer.platzeo_hafes0");

    // The same token a second time: nothing more to Google, a fresh token back.
    const again = await tap(token);
    await settle();
    expect(again.status).toBe(409);
    const body = await again.json();
    expect(body.token).toBeTruthy();
    expect(body.token).not.toBe(token);
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);

    // A made-up token, another card's token and no token send nothing.
    await tap(`${Date.now() + 60_000}.abc.forged`);
    await tap(issueGoogleSaveToken("card-2"));
    await tap(undefined);
    await settle();
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);

    // The fresh token works once.
    answerTap();
    const third = await tap(body.token);
    expect(third.status).toBe(200);
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(2);
  });

  it("lets the next tap retry at once after Google failed (S3CK-02)", async () => {
    answerTap();
    google.upsertLoyaltyObject.mockRejectedValueOnce(new Error("Google answered 500"));
    const token = issueGoogleSaveToken("card-1")!;
    const failed = await tap(token);
    expect(failed.status).toBe(502);
    const body = await failed.json();
    expect(body.error).toMatch(/konnte nicht erstellt werden/);
    // The failed send used up the posted token; the answer brings a new one.
    expect(typeof body.token).toBe("string");
    expect(body.token).not.toBe(token);
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(1);

    // The next tap posts that token and tries again, instead of a 409.
    fake.reset();
    answerTap();
    const retried = await tap(body.token);
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ url: "https://pay.google.com/gp/v/save/signed-jwt" });
    expect(google.upsertLoyaltyObject).toHaveBeenCalledTimes(2);

    // Both button scripts keep a token that comes with an error.
    const page = await (await open(base)).text();
    expect(page).toMatch(/if \(body\.token\) c\.token = body\.token;\s*say\(body\.error/);
  });
});
