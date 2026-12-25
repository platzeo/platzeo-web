/**
 * A restaurant whose guests pay, for the browser: the stand-in for Stripe's
 * API and one for its script. The real script does not load in a test; the
 * stand-in draws plain fields and tells the API what the guest entered. A
 * card number that ends in 0002 is declined.
 */
import type { BrowserContext } from "@playwright/test";
import { db, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import type { FakeConnect } from "../helpers/fake-stripe-connect";
import { createBookableRestaurant, type Restaurant } from "../helpers/fixtures";

const SCRIPT = `
window.Stripe = function (key, options) {
  const v = (o) => o.appearance.variables;
  const words = options.locale === "en"
    ? { number: "Card number", until: "Expiry date", code: "Security code" }
    : { number: "Kartennummer", until: "Gültig bis", code: "Prüfnummer" };
  let host = null;
  const confirm = async ({ clientSecret }) => {
    const declined = host.querySelector("input").value.replace(/\\s/g, "").endsWith("0002");
    await fetch("https://api.stripe.com/guest/" + (declined ? "declined" : "pays"), { method: "POST", body: clientSecret });
    return declined ? { error: { type: "card_error", message: options.locale === "en" ? "Your card was declined." : "Ihre Karte wurde abgelehnt." } } : {};
  };
  return {
    elements: (o) => ({
      create: () => {
        const ready = [];
        return {
          on: (name, run) => name === "ready" && ready.push(run),
          mount: (el) => {
            host = el;
            const input = (label, hint) => '<label style="display:block;font:500 14px Inter,system-ui,sans-serif;color:' + v(o).colorText + '">' + label +
              '<input placeholder="' + hint + '" style="display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:12px;border:1px solid #e6e6e6;border-radius:' + v(o).borderRadius +
              ';font:400 16px Inter,system-ui,sans-serif;background:' + v(o).colorBackground + ';color:' + v(o).colorText + '"></label>';
            el.innerHTML = '<div style="display:grid;gap:12px">' + input(words.number, "1234 1234 1234 1234") +
              '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' + input(words.until, options.locale === "en" ? "MM / YY" : "MM / JJ") + input(words.code, "CVC") + "</div></div>";
            setTimeout(() => ready.forEach((run) => run()), 0);
          },
          destroy: () => { if (host) host.innerHTML = ""; },
        };
      },
      getElement: () => null,
      submit: async () => ({}),
    }),
    confirmSetup: confirm,
    confirmPayment: confirm,
  };
};`;

export async function stripeInBrowser(context: BrowserContext, stripe: FakeConnect): Promise<void> {
  await context.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: SCRIPT }));
  await context.route("https://api.stripe.com/guest/**", async (route) => {
    const intent = stripe.bySecret(route.request().postData()!);
    if (route.request().url().endsWith("/pays")) stripe.guestPays(intent.id);
    else stripe.guestIsDeclined(intent.id);
    await route.fulfill({ json: {}, headers: { "Access-Control-Allow-Origin": "*" } });
  });
}

let made = 0;

export async function payingRestaurant(
  stripe: FakeConnect,
  mode: "off" | "card" | "deposit",
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<{ restaurant: Restaurant; orgId: string; stripeAccount: string }> {
  const [org] = await db
    .insert(schema.organisations)
    .values({ name: "Zahlbetrieb", billingEmail: uniqueEmail("zahlen"), billingStatus: "active", billingExempt: true, trialEndsAt: null })
    .returning();
  const stripeAccount = `acct_e2e${Date.now().toString(36)}${++made}`;
  stripe.add({ id: stripeAccount, object: "account" });
  stripe.completeAccount(stripeAccount);
  await db.insert(schema.paymentAccounts).values({
    orgId: org.id,
    livemode: false,
    idempotencyKey: crypto.randomUUID(),
    stripeAccountId: stripeAccount,
    chargesEnabled: true,
    cardPayments: "active",
    payoutsEnabled: true,
    detailsSubmitted: true,
    payoutTo: "DE•• 4321",
    syncedAt: new Date(),
  });
  const { restaurant } = await createBookableRestaurant({ orgId: org.id, guaranteeMode: mode, guaranteeFromPartySize: 2, ...overrides });
  return { restaurant, orgId: org.id, stripeAccount };
}
