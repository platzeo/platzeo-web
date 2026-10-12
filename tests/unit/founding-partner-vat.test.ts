import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLANS } from "@/lib/billing/plans";
import { foundingPartnerText, monthlyTotalCents, type BillingOverviewPayload } from "@/lib/billing/page-texts";
import {
  FOUNDING_PARTNER_COUPON_ID,
  PLAN_PRODUCT_IDS,
  foundingPartnerCouponId,
  resetTaxRateWarning,
  subscriptionExtras,
  vatTaxRateId,
} from "@/lib/billing/tax-and-discount";
import {
  COUPON,
  PLAN_PRODUCT_IDS as SCRIPT_PLAN_PRODUCT_IDS,
  SETUP_MARK,
  SetupStop,
  TAX_RATE,
  ensureCoupon,
  ensureTaxRate,
} from "../../scripts/stripe-setup-objects.mjs";
import { WEB_DIR } from "../../scripts/test-env.mjs";

// Owner's decisions of 2026-10-12: one fixed inclusive 19 % tax rate on the
// invoices (S3PR-02), and founding partners get 30 % off the plan for as long
// as the subscription runs, add-on and packs excluded (S3PR-03). No Stripe
// call: the setup functions run against a fake client.

type Call = { method: string; args: unknown[] };

/** A Stripe stand-in with the tax rates and coupons it "has". */
function fakeStripe(state: { rates?: Record<string, unknown>[]; coupon?: Record<string, unknown> | null } = {}) {
  const calls: Call[] = [];
  const rates = [...(state.rates ?? [])];
  let coupon = state.coupon ?? null;
  const client = {
    taxRates: {
      list: (...args: unknown[]) => {
        calls.push({ method: "taxRates.list", args });
        return (async function* () {
          for (const r of rates) yield r;
        })();
      },
      create: async (...args: unknown[]) => {
        calls.push({ method: "taxRates.create", args });
        const p = args[0] as Record<string, unknown>;
        const created = { id: `txr_fake_${rates.length + 1}`, active: true, ...p };
        rates.push(created);
        return created;
      },
    },
    coupons: {
      retrieve: async (...args: unknown[]) => {
        calls.push({ method: "coupons.retrieve", args });
        if (!coupon) throw Object.assign(new Error("No such coupon"), { code: "resource_missing" });
        return coupon;
      },
      create: async (...args: unknown[]) => {
        calls.push({ method: "coupons.create", args });
        const p = args[0] as { id: string; applies_to: { products: string[] } } & Record<string, unknown>;
        coupon = { ...p, valid: true, applies_to: { products: p.applies_to.products } };
        return coupon;
      },
    },
  };
  return { client, calls, created: (m: string) => calls.filter((c) => c.method === m) };
}

describe("the Stripe setup (S3PR-02, S3PR-03)", () => {
  it("makes one 19 % inclusive VAT rate and finds it again on the next run", async () => {
    const fake = fakeStripe();
    const first = await ensureTaxRate(fake.client);
    expect(first.created).toBe(true);
    expect(fake.created("taxRates.create")).toHaveLength(1);
    expect(fake.created("taxRates.create")[0].args[0]).toMatchObject({
      percentage: 19,
      inclusive: true,
      country: "DE",
      tax_type: "vat",
      metadata: { created_by: SETUP_MARK, purpose: TAX_RATE.purpose },
    });
    const second = await ensureTaxRate(fake.client);
    expect(second).toEqual({ id: first.id, created: false });
    expect(fake.created("taxRates.create")).toHaveLength(1);
  });

  it("does not take a foreign or exclusive 19 % rate for its own", async () => {
    const fake = fakeStripe({
      rates: [
        { id: "txr_other_product", percentage: 19, inclusive: true, metadata: { created_by: "rathblume pay" } },
        { id: "txr_exclusive", percentage: 19, inclusive: false, metadata: { created_by: SETUP_MARK, purpose: TAX_RATE.purpose } },
      ],
    });
    const result = await ensureTaxRate(fake.client);
    expect(result.created).toBe(true);
    expect(result.id).not.toMatch(/other_product|exclusive/);
  });

  it("makes the founding-partner coupon: 30 % forever, on the three plan products only", async () => {
    const fake = fakeStripe();
    const first = await ensureCoupon(fake.client);
    expect(first).toEqual({ id: "platzeo_founding_partner", created: true });
    expect(fake.created("coupons.create")[0].args[0]).toMatchObject({
      id: "platzeo_founding_partner",
      name: "Gründungspartner",
      percent_off: 30,
      duration: "forever",
      applies_to: { products: ["platzeo_plan_starter", "platzeo_plan_pro", "platzeo_plan_kette"] },
    });
    const products = (fake.created("coupons.create")[0].args[0] as { applies_to: { products: string[] } }).applies_to.products;
    expect(products).not.toContain("platzeo_addon_loyalty");
    expect(products).not.toContain("platzeo_pack_reservations_50");
    // Second run: found by its id, nothing new.
    expect(await ensureCoupon(fake.client)).toEqual({ id: "platzeo_founding_partner", created: false });
    expect(fake.created("coupons.create")).toHaveLength(1);
  });

  it("stops on a coupon with that id and other terms instead of using it", async () => {
    for (const other of [
      { percent_off: 20, duration: "forever", applies_to: { products: COUPON.products } },
      { percent_off: 30, duration: "once", applies_to: { products: COUPON.products } },
      { percent_off: 30, duration: "forever", applies_to: { products: [...COUPON.products, "platzeo_addon_loyalty"] } },
      { percent_off: 30, duration: "forever" },
    ]) {
      const fake = fakeStripe({ coupon: { id: COUPON.id, valid: true, ...other } });
      await expect(ensureCoupon(fake.client)).rejects.toBeInstanceOf(SetupStop);
      expect(fake.created("coupons.create")).toEqual([]);
    }
  });

  it("names the same plan products in the script, its objects and the app", () => {
    expect([...PLAN_PRODUCT_IDS]).toEqual(SCRIPT_PLAN_PRODUCT_IDS);
    const script = readFileSync(join(WEB_DIR, "scripts", "stripe-setup.mjs"), "utf8");
    const planProducts = [...script.matchAll(/id: "(platzeo_plan_[a-z]+)"/g)].map((m) => m[1]);
    expect(planProducts).toEqual(SCRIPT_PLAN_PRODUCT_IDS);
    expect(COUPON.id).toBe(FOUNDING_PARTNER_COUPON_ID);
  });

  it("prints the tax rate, the coupon and their env lines in the dry run", () => {
    const out = execFileSync(process.execPath, [join(WEB_DIR, "scripts", "stripe-setup.mjs"), "--dry-run"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" },
    });
    expect(out).toContain('would ensure tax rate "USt." 19 % inclusive (DE, vat)');
    expect(out).toContain(
      'would ensure coupon platzeo_founding_partner ("Gründungspartner"): 30 % off, duration forever, applies to platzeo_plan_starter, platzeo_plan_pro, platzeo_plan_kette only',
    );
    expect(out).toContain("STRIPE_TAX_RATE_ID=<txr id>");
    expect(out).toContain("STRIPE_COUPON_FOUNDING_PARTNER=platzeo_founding_partner");
  });
});

describe("what the app sends to Stripe", () => {
  afterEach(() => {
    delete process.env.STRIPE_TAX_RATE_ID;
    delete process.env.STRIPE_COUPON_FOUNDING_PARTNER;
    resetTaxRateWarning();
    vi.restoreAllMocks();
  });

  it("without STRIPE_TAX_RATE_ID: no tax rate, and the log says so once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(vatTaxRateId()).toBeNull();
    expect(vatTaxRateId()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("invoices carry no VAT line");
    expect(subscriptionExtras({ foundingPartner: false })).toEqual({});
  });

  it("with it: every subscription change carries the rate; a founding partner also the coupon", () => {
    process.env.STRIPE_TAX_RATE_ID = "txr_test_19";
    expect(subscriptionExtras({ foundingPartner: false })).toEqual({ default_tax_rates: ["txr_test_19"] });
    expect(subscriptionExtras({ foundingPartner: true })).toEqual({
      default_tax_rates: ["txr_test_19"],
      discounts: [{ coupon: "platzeo_founding_partner" }],
    });
    process.env.STRIPE_COUPON_FOUNDING_PARTNER = "coupon_by_hand";
    expect(foundingPartnerCouponId()).toBe("coupon_by_hand");
  });
});

describe("the billing page of a founding partner", () => {
  const overview = (over: Partial<BillingOverviewPayload> = {}) =>
    ({
      exempt: false,
      foundingPartner: true,
      plan: { ...PLANS.pro, id: "pro", graceReservations: 40 },
      subscription: { exists: true },
      loyalty: { booked: false, endsAt: null, priceCents: 500 },
      ...over,
    }) as unknown as BillingOverviewPayload;

  it("names the discount and the lower price; the add-on stays at full price", () => {
    expect(foundingPartnerText(overview())).toBe(
      "Als Gründungspartner zahlen Sie 30 % weniger für Ihren Tarif, solange Ihr Abonnement läuft: 19,60 € statt 28 € pro Monat inkl. USt. Das Treueprogramm und Reservierungspakete sind davon ausgenommen.",
    );
    expect(monthlyTotalCents(overview())).toBe(1960);
    expect(
      monthlyTotalCents(overview({ loyalty: { booked: true, endsAt: null, priceCents: 500 } as BillingOverviewPayload["loyalty"] })),
    ).toBe(2460);
  });

  it("before a plan is booked it says the discount comes with the booking", () => {
    expect(foundingPartnerText(overview({ subscription: { exists: false } as BillingOverviewPayload["subscription"] }))).toContain(
      "Er wird bei der Buchung abgezogen.",
    );
  });

  it("says nothing to anyone else", () => {
    expect(foundingPartnerText(overview({ foundingPartner: false }))).toBeNull();
    expect(foundingPartnerText(overview({ exempt: true }))).toBeNull();
    expect(monthlyTotalCents(overview({ foundingPartner: false }))).toBe(2800);
  });
});
