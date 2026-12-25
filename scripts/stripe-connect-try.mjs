#!/usr/bin/env node
/**
 * Goes through guest payments in the Stripe sandbox, by hand and against the
 * real API: account, card on file, collection, deposit, refund, dispute, fees,
 * balance and payouts. No
 * test runs this. It uses the same parameters as lib/payments, so a "no" of
 * Stripe here is one the app would get.
 *
 *   vw exec --env SK="vault://<the sandbox key>/password" -- node scripts/stripe-connect-try.mjs
 *
 * 1. Without an argument: makes a connected account as lib/payments/account.ts
 *    does and prints the link to Stripe's form. Connect has to be switched on
 *    in the dashboard first. Fill the form in with Stripe's test data
 *    (https://docs.stripe.com/connect/testing).
 * 2. With `ACCT=acct_…`: goes through the payments on that account.
 *    Payouts exist from the day after the first charges: run it once more then.
 * 3. With `ACCT=acct_… node scripts/stripe-connect-try.mjs delete`: removes it.
 *
 * Refuses anything but a test key.
 */
import Stripe from "stripe";

const key = process.env.SK ?? "";
if (!/^(?:sk|rk)_test_/.test(key)) {
  console.error("SK is not a test key, stopping.");
  process.exit(1);
}
const stripe = new Stripe(key);
const account = process.env.ACCT;
const on = { stripeAccount: account };
let failed = 0;

const show = (label, facts) => console.log(label, JSON.stringify(facts));
/** One step; the others go on when it fails. */
async function step(label, run) {
  try {
    const result = await run();
    show(`ok    ${label}`, result.say ?? {});
    return result;
  } catch (err) {
    failed += 1;
    // Of an error of Stripe only its facts, as lib/stripe-error.ts does it.
    show(`FAIL  ${label}`, err.type ? { type: err.type, code: err.code, declined: err.decline_code, status: err.statusCode, request: err.requestId } : { message: err.message });
    return null;
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(`expected ${message}`);
}

if (process.argv[2] === "delete") {
  await step("delete account", async () => ({ say: { deleted: (await stripe.accounts.del(account)).deleted } }));
} else if (!account) {
  const made = await step("create account", async () => {
    const acct = await stripe.accounts.create(
      {
      country: "DE",
      email: "test@staging.example",
      controller: {
        stripe_dashboard: { type: "express" },
        requirement_collection: "stripe",
        fees: { payer: "account" },
        losses: { payments: "stripe" },
      },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: { name: "Testlokal", mcc: "5812" },
      settings: { payments: { statement_descriptor: "Testlokal" } },
      metadata: { purpose: "platzeo connect trial" },
      },
      // As lib/payments/account.ts: Express with the losses at Stripe exists since this version.
      { apiVersion: "2026-06-24.preview" },
    );
    expect(acct.controller?.losses?.payments === "stripe", `the losses at Stripe, not at ${acct.controller?.losses?.payments}`);
    return { acct, say: { id: acct.id, controller: acct.controller, capabilities: acct.capabilities, due: acct.requirements?.currently_due } };
  });
  if (made) {
    await step("onboarding link", async () => {
      const page = "https://www.platzeo.de/admin/settings?tab=booking";
      const link = await stripe.accountLinks.create({ account: made.acct.id, type: "account_onboarding", refresh_url: page, return_url: page });
      console.log(`\nFill in: ${link.url}\nThen:    ACCT=${made.acct.id} node scripts/stripe-connect-try.mjs\n`);
      return {};
    });
  }
} else {
  await step("account state", async () => {
    const a = await stripe.accounts.retrieve(account);
    const bank = a.external_accounts?.data?.[0];
    expect(a.charges_enabled && a.capabilities?.card_payments === "active", "an account that can charge: finish Stripe's form first");
    return { say: { payouts: a.payouts_enabled, bank: bank && `${bank.country} ${bank.last4}`, due: a.requirements?.currently_due, statement: a.settings?.payments?.statement_descriptor } };
  });
  await step("dashboard link", async () => ({ say: { host: new URL((await stripe.accounts.createLoginLink(account)).url).host } }));
  await step("wallet domain", async () => {
    const d = await stripe.paymentMethodDomains.create({ domain_name: "www.platzeo.de" }, on);
    return { say: { applePay: d.apple_pay?.status, googlePay: d.google_pay?.status } };
  });

  /** A card on file, the way the guest's browser would confirm it. */
  async function cardOnFile(paymentMethod) {
    const customer = await stripe.customers.create({ metadata: { purpose: "connect trial" } }, on);
    const intent = await stripe.setupIntents.create({ customer: customer.id, payment_method_types: ["card"], usage: "off_session" }, on);
    const done = await stripe.setupIntents.confirm(intent.id, { payment_method: paymentMethod }, on);
    expect(done.status === "succeeded", `a saved card, not ${done.status}`);
    return { customer: customer.id, card: done.payment_method };
  }
  const fee = (file, amount, idempotencyKey) =>
    stripe.paymentIntents.create(
      {
        amount, currency: "eur", application_fee_amount: Math.round((amount * 15) / 1000), payment_method_types: ["card"],
        customer: file.customer, payment_method: file.card, off_session: true, confirm: true,
      },
      { ...on, idempotencyKey },
    );

  const saved = await step("card on file", async () => {
    const file = await cardOnFile("pm_card_visa");
    return { file, say: file };
  });
  if (saved) {
    await step("collection, asked twice with one key: one charge", async () => {
      const idempotencyKey = crypto.randomUUID();
      const [a, b] = [await fee(saved.file, 4000, idempotencyKey), await fee(saved.file, 4000, idempotencyKey)];
      expect(a.id === b.id && a.status === "succeeded", "the same intent, succeeded");
      return { say: { intent: a.id, status: a.status } };
    });
    await step("remove the card", async () => ({ say: { customer: (await stripe.paymentMethods.detach(saved.file.card, {}, on)).customer } }));
  }
  await step("collection the bank declines: the intent can be finished with the guest", async () => {
    const file = await cardOnFile("pm_card_authenticationRequired").catch(() => cardOnFile("pm_card_chargeCustomerFail"));
    try {
      await fee(file, 4000, crypto.randomUUID());
    } catch (err) {
      const intent = await stripe.paymentIntents.retrieve(err.payment_intent.id, {}, on);
      expect(err.type === "StripeCardError" && intent.status === "requires_payment_method", `requires_payment_method, not ${intent.status}`);
      const finished = await stripe.paymentIntents.confirm(intent.id, { payment_method: "pm_card_visa" }, on);
      expect(finished.status === "succeeded", `another card to work, not ${finished.status}`);
      const cancelled = await stripe.paymentIntents.cancel(intent.id, {}, on).catch((e) => e.type);
      return { say: { code: err.code, then: finished.status, cancelAfterwards: cancelled } };
    }
    throw new Error("expected the bank to decline");
  });

  const deposit = await step("deposit with our share", async () => {
    const intent = await stripe.paymentIntents.create({ amount: 16000, currency: "eur", application_fee_amount: 240, payment_method_types: ["card"] }, on);
    const paid = await stripe.paymentIntents.confirm(intent.id, { payment_method: "pm_card_visa", expand: ["latest_charge"] }, on);
    expect(paid.status === "succeeded", `succeeded, not ${paid.status}`);
    const charge = paid.latest_charge;
    return { intent: paid.id, fee: charge.application_fee, say: { charge: charge.id, fee: charge.application_fee_amount, statement: charge.calculated_statement_descriptor } };
  });
  /** Stripe's fee and ours, as lib/payments/our-share.ts reads them. */
  const booked = async (intentId) => {
    const intent = await stripe.paymentIntents.retrieve(intentId, { expand: ["latest_charge.balance_transaction"] }, on);
    const b = intent.latest_charge.balance_transaction;
    const sum = (ours) => b.fee_details.filter((f) => (f.type === "application_fee") === ours).reduce((n, f) => n + f.amount, 0);
    return { id: b.id, stripe: sum(false), ours: sum(true), net: b.net, amount: b.amount };
  };
  if (deposit) {
    await step("both fees on the payment, and what is left", async () => {
      const b = await booked(deposit.intent);
      expect(b.ours === 240 && b.stripe > 0, `our 240 cents and a fee of Stripe, not ${b.ours} and ${b.stripe}`);
      expect(b.net === b.amount - b.stripe - b.ours, "the net to be the amount less both fees");
      return { say: b };
    });
    await step("refund in two parts gives our share back in proportion", async () => {
      const back = async (amount) => {
        const r = await stripe.refunds.create({ payment_intent: deposit.intent, amount, refund_application_fee: true }, { ...on, idempotencyKey: crypto.randomUUID() });
        const f = await stripe.applicationFees.retrieve(typeof deposit.fee === "string" ? deposit.fee : deposit.fee.id);
        return { status: r.status, share: f.amount_refunded };
      };
      return { say: { first: await back(6000), second: await back(10000) } };
    });
  }
  await step("cancel an intent nobody paid", async () => {
    const intent = await stripe.paymentIntents.create({ amount: 4000, currency: "eur", application_fee_amount: 60, payment_method_types: ["card"] }, on);
    return { say: { status: (await stripe.paymentIntents.cancel(intent.id, {}, on)).status } };
  });
  const disputeOf = async (intent) => {
    let dispute;
    for (let i = 0; i < 10 && !dispute; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      [dispute] = (await stripe.disputes.list({ payment_intent: intent }, on)).data;
    }
    expect(dispute, "a dispute within 15 seconds");
    return dispute;
  };
  /** The status Stripe gives it, or the code it refuses it with. */
  const outcome = (ask) => ask().then((made) => made.status, (err) => err.code ?? err.type);
  await step("dispute, lost, and our share given back", async () => {
    const intent = await stripe.paymentIntents.create(
      { amount: 5000, currency: "eur", application_fee_amount: 75, payment_method_types: ["card"], payment_method: "pm_card_createDispute", confirm: true, expand: ["latest_charge"] },
      on,
    );
    const dispute = await disputeOf(intent.id);
    const refused = await stripe.refunds.create({ payment_intent: intent.id, amount: 100 }, on).then(() => "refund went through", (e) => e.code);
    await stripe.disputes.close(dispute.id, {}, on);
    const feeId = intent.latest_charge.application_fee;
    const share = await stripe.applicationFees.createRefund(typeof feeId === "string" ? feeId : feeId.id, { amount: 75 });
    const [after] = (await stripe.disputes.list({ payment_intent: intent.id }, on)).data;
    const costs = after.balance_transactions.map((b) => ({ type: b.type, amount: b.amount, fee: b.fee, net: b.net }));
    return { say: { status: dispute.status, now: after.status, refundMeanwhile: refused, share: share.amount, costs } };
  });
  await step("refund during an inquiry of the bank: does it go through, and does it settle it", async () => {
    const intent = await stripe.paymentIntents.create(
      { amount: 5000, currency: "eur", application_fee_amount: 75, payment_method_types: ["card"], payment_method: "pm_card_createDisputeInquiry", confirm: true },
      on,
    );
    const dispute = await disputeOf(intent.id);
    expect(dispute.status.startsWith("warning_"), `an inquiry, not ${dispute.status}`);
    // The app sends it (DECIDING_DISPUTES in lib/payments/store.ts) and waits an hour after "charge_disputed".
    const part = await outcome(() => stripe.refunds.create({ payment_intent: intent.id, amount: 1000, refund_application_fee: true }, on));
    const [then] = (await stripe.disputes.list({ payment_intent: intent.id }, on)).data;
    return { say: { inquiry: dispute.status, refund: part, inquiryThen: then.status } };
  });
  await step("refund with an empty balance: refused, or waiting for money", async () => {
    // This card's money is there at once, and a payout by hand takes it all.
    const intent = await stripe.paymentIntents.create(
      { amount: 5000, currency: "eur", application_fee_amount: 75, payment_method_types: ["card"], payment_method: "pm_card_bypassPending", confirm: true },
      on,
    );
    const there = async () => (await stripe.balance.retrieve({}, on)).available.filter((b) => b.currency === "eur").reduce((n, b) => n + b.amount, 0);
    const before = await there();
    const emptied = before > 0 ? await outcome(() => stripe.payouts.create({ amount: before, currency: "eur" }, on)) : "nothing to pay out";
    // "balance_insufficient" ends the refund and the owner gets a mail; "pending" waits for the next money.
    const refund = await outcome(() => stripe.refunds.create({ payment_intent: intent.id, refund_application_fee: true }, on));
    return { say: { before, emptied, left: await there(), refund } };
  });
  // How Stripe books each kind of movement: whether our share comes back with
  // an entry of its own decides nothing here, but the sums on the page
  // "Zahlungen" have to agree with it.
  await step("the account's movements, newest first", async () => {
    const { data } = await stripe.balanceTransactions.list({ limit: 20 }, on);
    expect(data.length > 0, "movements");
    return { say: data.map((b) => [b.type, b.amount, b.fee, b.net, b.fee_details.map((f) => f.type).join("+")].join(" ")) };
  });
  await step("balance that waits for the next payout", async () => {
    const { available, pending } = await stripe.balance.retrieve({}, on);
    const euros = (list) => list.filter((b) => b.currency === "eur").reduce((n, b) => n + b.amount, 0);
    expect(typeof euros(pending) === "number", "a balance in euros");
    return { say: { available: euros(available), pending: euros(pending) } };
  });
  await step("payouts, and the payments in the newest one", async () => {
    const { data } = await stripe.payouts.list({ limit: 10 }, on);
    const newest = data.find((p) => p.automatic);
    if (!newest) return { say: { payouts: data.length, next: "none yet, run this again tomorrow" } };
    const inside = [];
    for await (const b of stripe.balanceTransactions.list({ payout: newest.id, limit: 100, expand: ["data.source"] }, on)) inside.push(b);
    const intents = inside.filter((b) => b.source?.object === "charge").map((b) => b.source.payment_intent);
    const net = inside.filter((b) => b.type !== "payout").reduce((n, b) => n + b.net, 0);
    expect(intents.length > 0 && intents.every(Boolean), "charges with their payment intents");
    expect(net === newest.amount, `the movements to add up to ${newest.amount}, not ${net}`);
    return { say: { id: newest.id, status: newest.status, amount: newest.amount, arrives: new Date(newest.arrival_date * 1000).toISOString().slice(0, 10), intents } };
  });
  console.log(failed ? `\n${failed} step(s) failed.` : "\nEverything went through.");
}
process.exitCode = failed ? 1 : 0;
