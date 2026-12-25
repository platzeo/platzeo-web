import { inspect } from "node:util";
import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StripeAway } from "@/lib/payments/attempts";
import { accountState, canCharge, type AccountFacts } from "@/lib/payments/account-state";
import { paymentsConfig } from "@/lib/payments/config";
import { feeOf, guaranteeFor, termsId } from "@/lib/payments/guarantee";
import { loggable } from "@/lib/stripe-error";
import { bookingLink, feeLink, paymentToken, readPaymentToken } from "@/lib/payments/token";

const RULE = { guaranteeMode: "card" as const, guaranteeCentsPerPerson: 2000, guaranteeFromPartySize: 6, guaranteeDeadlineHours: 24 };
const BOOKING = { date: "2027-01-09", time: "19:00", partySize: 8, request: false, lang: "de" as const };
const NOW = new Date("2027-01-02T12:00:00Z");

describe("the terms of a guarantee", () => {
  it("asks from the party size on, for the amount per person, with a deadline as date and time", () => {
    expect(guaranteeFor(RULE, { ...BOOKING, partySize: 5 }, NOW)).toBeNull();
    expect(guaranteeFor({ ...RULE, guaranteeMode: "off" }, BOOKING, NOW)).toBeNull();
    const terms = guaranteeFor(RULE, BOOKING, NOW)!;
    expect(terms).toMatchObject({ kind: "card", amount: 16_000, visit: "2027-01-09T18:00:00.000Z", deadline: "2027-01-08T18:00:00.000Z" });
    expect(terms.text).toBe(
      "Heute wird nichts abgebucht. Kommen Sie nicht oder sagen nach Fr., 8.1., 19:00 Uhr ab, kann das Restaurant bis zu 160\u00a0€ berechnen. Sie können nachweisen, dass dem Restaurant kein oder ein geringerer Schaden entstanden ist.",
    );
    expect(guaranteeFor({ ...RULE, guaranteeMode: "deposit" }, { ...BOOKING, lang: "en" }, NOW)!.text).toBe(
      "€160 deposit, taken off your bill. Cancel by Fri 8 Jan, 7 pm and you get it all back. If you don't come or cancel later, the restaurant keeps the deposit. You may show that the restaurant had no damage or a smaller one.",
    );
  });

  it("counts the hours of the deadline as they pass when the clocks change in between", () => {
    const terms = guaranteeFor(RULE, { ...BOOKING, date: "2027-03-28" }, NOW)!;
    expect(Date.parse(terms.visit) - Date.parse(terms.deadline)).toBe(24 * 3_600_000);
    expect(terms.text).toContain("Sa., 27.3., 18:00 Uhr");
  });

  it("does not promise a free cancellation that is over already, and that is another agreement", () => {
    const before = guaranteeFor(RULE, BOOKING, new Date("2027-01-08T17:59:00Z"))!;
    const after = guaranteeFor(RULE, BOOKING, new Date("2027-01-08T18:01:00Z"))!;
    expect(after.text).not.toContain("nach Fr.");
    expect(termsId(after)).not.toBe(termsId(before));
  });

  it("takes 1.5 % in whole cents", () => {
    expect([16_000, 100, 33].map(feeOf)).toEqual([240, 2, 0]);
  });
});

describe("the switch", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is on only with all three values of one mode", () => {
    const set = (secret: string, publishable: string, webhook: string) => {
      vi.stubEnv("STRIPE_CONNECT_SECRET_KEY", secret);
      vi.stubEnv("STRIPE_CONNECT_PUBLISHABLE_KEY", publishable);
      vi.stubEnv("STRIPE_CONNECT_WEBHOOK_SECRET", webhook);
      return paymentsConfig();
    };
    expect(set("sk_test_a", "pk_test_a", "whsec_abcdef")).toMatchObject({ livemode: false });
    expect(set("sk_live_a", "pk_live_a", "whsec_abcdef")).toMatchObject({ livemode: true });
    expect(set("sk_live_a", "pk_test_a", "whsec_abcdef")).toBeNull();
    expect(set("sk_test_a", "pk_test_a", "")).toBeNull();
    expect(set("", "pk_test_a", "whsec_abcdef")).toBeNull();
  });
});

describe("the token of a payment page", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens what it was made for and nothing else, and carries its end", () => {
    vi.stubEnv("AUTH_SECRET", "unit-test-secret");
    const [a, b] = ["0b6f2f0e-7f0a-4c39-9b57-0a8f6f3f9a01", "0b6f2f0e-7f0a-4c39-9b57-0a8f6f3f9a02"];
    const booking = bookingLink({ id: a, createdAt: new Date("2027-01-02T12:00:00Z") });
    const token = paymentToken(booking);
    expect(readPaymentToken(token)).toEqual({ paymentId: a, collection: null, until: new Date("2027-01-03T12:00:00Z") });
    const fee = feeLink({ id: b, paymentId: a }, new Date("2027-01-09T12:00:00Z"));
    expect(readPaymentToken(paymentToken(fee))).toEqual({ paymentId: a, collection: b, until: new Date("2027-01-10T12:00:00Z") });
    const [, what, until, mac] = token.split(".");
    const forged = [`${b}.${what}.${until}.${mac}`, `${a}.${b}.${until}.${mac}`, `${a}.${what}.${Number(until) + 1}.${mac}`];
    for (const junk of ["", a, `${a}.`, `${token}.x`, null, 7, ...forged]) expect(readPaymentToken(junk)).toBeNull();
  });
});

describe("the state of a Stripe account", () => {
  const ready: AccountFacts = {
    chargesEnabled: true, cardPayments: "active", payoutsEnabled: true, detailsSubmitted: true,
    disabledReason: null, requirements: [], payoutTo: "DE•• 4321",
  };
  it("keeps being paid and being paid out apart", () => {
    expect(accountState(null)).toBe("none");
    expect(accountState(ready)).toBe("ready");
    expect(accountState({ ...ready, detailsSubmitted: false, chargesEnabled: false })).toBe("started");
    expect(accountState({ ...ready, payoutsEnabled: false, requirements: ["external_account"] })).toBe("missing");
    expect(accountState({ ...ready, payoutsEnabled: false })).toBe("no_payouts");
    expect(accountState({ ...ready, chargesEnabled: false })).toBe("checking");
    expect(accountState({ ...ready, disabledReason: "rejected.fraud" })).toBe("blocked");
    expect(canCharge({ ...ready, cardPayments: "pending" })).toBe(false);
  });
});

describe("an error of Stripe in the log", () => {
  it("is its type, codes, status and request id, and nothing of the answer", () => {
    const raw = { type: "card_error", code: "card_declined", decline_code: "lost_card", message: "for pi_1_secret_x", payment_intent: { client_secret: "pi_1_secret_x" } };
    const err = Stripe.errors.StripeError.generate({ ...raw, statusCode: 402, requestId: "req_1" } as Parameters<typeof Stripe.errors.StripeError.generate>[0]);
    for (const logged of [loggable(err), new StripeAway(err)]) {
      expect(String(logged)).toContain("StripeCardError card_declined lost_card 402 req_1");
      expect(inspect(logged, { depth: 10 })).not.toContain("secret");
    }
  });
});
