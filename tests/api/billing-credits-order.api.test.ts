/**
 * Pack credits when Stripe's events arrive at the same time, in any order or
 * more than once. The balance must end the same every time.
 *
 * Every event is built and signed locally; nothing talks to Stripe.
 */
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { charge, checkoutSession, dispute, event, refund, stripeId } from "../fixtures/stripe/events";
import {
  ALERT_EMAIL,
  billing,
  createOrg,
  createOrgRestaurant,
  dateIn,
  deliver,
  eventRow,
  grantCredits,
  ledgerOf,
  lockWaiters,
  mailText,
  orgRow,
  setUsage,
  type Delivery,
  type Organisation,
} from "../helpers/billing";
import { db, resetDb, schema, sql } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { clearInbox, mailsTo, waitForMail } from "../helpers/mailpit";

const HOUR_MS = 3_600_000;

/** Credits from elsewhere. Taking back too much shows up here. */
const OTHER = 50;

beforeAll(async () => {
  await resetDb();
  await clearInbox();
});

/** A payment for two packs (100 credits, 20 euros) and the events it can cause. */
function packPayment(orgId: string) {
  const paymentIntent = stripeId("pi");
  const chargeId = stripeId("ch");
  const disputeId = stripeId("dp");
  const refundIds = { A: stripeId("re"), B: stripeId("re") };
  const metadata = { kind: "pack", orgId, quantity: "2" };
  return {
    paymentIntent,
    purchase: () =>
      event(
        "checkout.session.completed",
        checkoutSession({ mode: "payment", orgId, paymentIntent, metadata, amountSubtotal: 2000 }),
      ),
    refund: (amountRefunded: number) =>
      event("charge.refunded", charge({ id: chargeId, paymentIntent, amount: 2000, amountRefunded, metadata })),
    /** One refund of 5 euros, by itself; `refund()` above carries the total of the charge. */
    single: (which: "A" | "B", status: "succeeded" | "failed") =>
      event(
        status === "failed" ? "refund.failed" : "refund.created",
        refund({ id: refundIds[which], paymentIntent, charge: chargeId, amount: 500, status }),
      ),
    // After a partial refund only the rest is disputed.
    dispute: (amount: number) =>
      event("charge.dispute.created", dispute({ id: disputeId, paymentIntent, charge: chargeId, amount })),
    closed: (status: Stripe.Dispute.Status) =>
      event(status === "prevented" ? "charge.dispute.updated" : "charge.dispute.closed", dispute({ id: disputeId, paymentIntent, charge: chargeId, amount: 2000, status })),
  };
}

async function orgWithOtherCredits(): Promise<Organisation> {
  const org = await createOrg();
  await grantCredits(org.id, OTHER);
  return org;
}

const balance = async (orgId: string) => (await orgRow(orgId)).packCredits;

/**
 * Hold the organisation's row while the events come in one after the other,
 * each once the one before is stuck or answered, then let go. That is the
 * worst case of a simultaneous delivery, the same on every run.
 */
async function deliverTogether(orgId: string, events: Stripe.Event[]): Promise<Delivery[]> {
  const running: Promise<Delivery>[] = [];
  let answered = 0;
  await sql.begin(async (tx) => {
    await tx`select id from organisations where id = ${orgId} for update`;
    for (const evt of events) {
      running.push(deliver(evt).finally(() => (answered += 1)));
      await expect
        .poll(async () => (await lockWaiters()) + answered, { interval: 20, timeout: 10_000 })
        .toBe(running.length);
    }
  });
  return Promise.all(running);
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

describe("events of one payment at the same time", () => {
  it("takes back the larger of two partial refunds, not both", async () => {
    const org = await orgWithOtherCredits();
    const pack = packPayment(org.id);
    await deliver(pack.purchase());
    await deliverTogether(org.id, [pack.refund(500), pack.refund(1000)]);
    expect(await balance(org.id)).toBe(OTHER + 50);
  });

  it("takes back a refunded and disputed purchase once", async () => {
    const org = await orgWithOtherCredits();
    const pack = packPayment(org.id);
    await deliver(pack.purchase());
    await deliverTogether(org.id, [pack.refund(1000), pack.dispute(1000)]);
    expect(await balance(org.id)).toBe(OTHER);
  });

  it("applies a refund that comes in while its purchase is being recorded", async () => {
    const org = await orgWithOtherCredits();
    const pack = packPayment(org.id);
    await deliverTogether(org.id, [pack.purchase(), pack.refund(1000)]);
    expect(await balance(org.id)).toBe(OTHER + 50);
  });
});

describe("events of one payment in every order", () => {
  it.each([
    { name: "two partial refunds", keeps: 50, others: ["refund 500", "refund 1000"] },
    { name: "a partial refund and a dispute of the rest", keeps: 0, others: ["refund 1000", "dispute 1000"] },
    { name: "a dispute that is lost", keeps: 0, others: ["dispute 2000", "closed lost"] },
    { name: "an inquiry that is closed", keeps: 100, others: ["dispute 2000", "closed warning_closed"] },
    { name: "a partial refund and a dispute that is won", keeps: 50, others: ["refund 1000", "dispute 1000", "closed won"] },
    { name: "a partial refund and a dispute that is prevented", keeps: 50, others: ["refund 1000", "dispute 1000", "closed prevented"] },
    { name: "a refund that fails", keeps: 100, others: ["refund 500", "A succeeded", "A failed"] },
    { name: "a refund that fails and a second one", keeps: 75, others: ["refund 500", "A failed", "B succeeded"] },
  ])("ends with the same balance: $name", async ({ keeps, others }) => {
    for (const order of permutations(["purchase", ...others])) {
      const org = await orgWithOtherCredits();
      const pack = packPayment(org.id);
      for (const step of order) {
        const [kind, value] = step.split(" ");
        const evt =
          kind === "purchase"
            ? pack.purchase()
            : kind === "refund"
              ? pack.refund(Number(value))
              : kind === "dispute"
                ? pack.dispute(Number(value))
                : kind === "A" || kind === "B"
                  ? pack.single(kind, value as "succeeded" | "failed")
                  : pack.closed(value as Stripe.Dispute.Status);
        // Stripe may deliver an event more than once.
        await deliver(evt);
        await deliver(evt);
      }
      expect(await balance(org.id), order.join(", ")).toBe(OTHER + keeps);
      const ledger = await ledgerOf(org.id);
      expect(ledger.reduce((sum, row) => sum + row.delta, 0), order.join(", ")).toBe(OTHER + keeps);
    }
  });
});

describe("a dispute that is won", () => {
  it("gives back what the dispute took, not what was already used, and tells the owner once", async () => {
    const org = await createOrg();
    const pack = packPayment(org.id);
    await deliver(pack.purchase());
    // 70 of the 100 credits are used before the dispute.
    await db.update(schema.organisations).set({ packCredits: 30 }).where(eq(schema.organisations.id, org.id));
    await deliver(pack.dispute(2000));
    expect(await balance(org.id)).toBe(0);

    await deliver(pack.closed("won"));
    await deliver(pack.closed("won"));
    expect(await balance(org.id)).toBe(30);
    expect((await ledgerOf(org.id)).at(-1)).toMatchObject({ reason: "dispute_ended", delta: 30, balanceAfter: 30 });
    const mails = (await mailsTo(org.billingEmail)).filter((m) => m.subject.includes("wieder gutgeschrieben"));
    expect(mails).toHaveLength(1);
    expect(mailText(mails[0])).toContain("30 Reservierungen wieder gutgeschrieben.");
  });
});

describe("a refund while reservations still use the pack", () => {
  it.each([
    { name: "after", cancelFirst: false },
    { name: "before", cancelFirst: true },
  ])("leaves the same balance when they are cancelled $name it", async ({ cancelFirst }) => {
    const org = await createOrg();
    const { restaurant } = await createOrgRestaurant(org.id);
    const [guest] = await db
      .insert(schema.guests)
      .values({ restaurantId: restaurant.id, firstName: "Paula", lastName: "Paket", email: uniqueEmail("guest") })
      .returning();
    const book = async () => {
      const [reservation] = await db
        .insert(schema.reservations)
        .values({ restaurantId: restaurant.id, guestId: guest.id, date: dateIn(30), time: "18:00", partySize: 2, source: "online" })
        .returning();
      const used = await billing.db.transaction((tx) =>
        billing.quota.consumeReservationQuota(tx, { restaurantId: restaurant.id, reservationId: reservation.id }),
      );
      expect(used.bucket).toBe("pack");
      return reservation.id;
    };
    const cancel = (id: string) => billing.db.transaction((tx) => billing.quota.releaseReservationQuota(tx, id));

    const pack = packPayment(org.id);
    await deliver(pack.purchase());
    // The monthly quota is used up, so bookings take from the pack.
    await setUsage(org.id, { used: 1_000_000 });
    const early = [await book(), await book(), await book()];
    if (cancelFirst) for (const id of early) await cancel(id);
    await deliver(pack.refund(2000));
    expect(await balance(org.id)).toBe(0);

    // A transaction that waited for its turn carries an old time.
    await db.update(schema.creditLedger).set({ createdAt: new Date() }).where(eq(schema.creditLedger.orgId, org.id));

    // A pack bought later is not touched: what it paid for comes back to it.
    await grantCredits(org.id, OTHER);
    const late = await book();
    if (!cancelFirst) for (const id of early) await cancel(id);
    await cancel(late);
    expect(await balance(org.id)).toBe(OTHER);
    const ledger = await ledgerOf(org.id);
    expect(ledger.reduce((sum, row) => sum + row.delta, 0)).toBe(OTHER);
  });
});

describe("a refund or dispute without its purchase", () => {
  it("shows up as failed after a day, once, and still counts when the purchase arrives", async () => {
    const org = await orgWithOtherCredits();
    const pack = packPayment(org.id);
    const refund = pack.refund(1000);
    const disputed = pack.dispute(1000);
    const received = Date.now();
    const cronAfter = async (hours: number) =>
      (await billing.cron.runBillingCron(new Date(received + hours * HOUR_MS))).unmatchedPayments;

    expect((await deliver(refund)).body).toMatchObject({ waiting: true });
    expect((await deliver(disputed)).body).toMatchObject({ waiting: true });
    expect(await cronAfter(23)).toBe(0);
    expect(await eventRow(refund.id)).toMatchObject({ status: "waiting" });

    // `failed` is what the platform's billing page lists.
    expect(await cronAfter(25)).toBe(2);
    expect(await eventRow(refund.id)).toMatchObject({ status: "failed" });
    expect((await eventRow(refund.id))?.error).toContain(pack.paymentIntent);
    expect(await cronAfter(26)).toBe(0);

    // A platform admin has it processed again: still nothing there, so it goes for good.
    expect((await billing.webhook.replayStripeEvent(refund.id)).body).toMatchObject({ ignored: true });
    expect(await cronAfter(50)).toBe(0);
    expect(await eventRow(refund.id)).toMatchObject({ status: "ignored", payload: null });

    // The dispute reached a human at once, and only once.
    const alerts = (await mailsTo(ALERT_EMAIL)).filter((m) =>
      mailText(m).includes((disputed.data.object as Stripe.Dispute).id),
    );
    expect(alerts).toHaveLength(1);

    await deliver(pack.purchase());
    expect(await balance(org.id)).toBe(OTHER);
    expect(await eventRow(disputed.id)).toMatchObject({ status: "processed", payload: null });
  });

  it("names the credits that are left in the mail about the purchase", async () => {
    const org = await createOrg();
    const pack = packPayment(org.id);
    await deliver(pack.refund(1000));
    await deliver(pack.purchase());
    await waitForMail({ to: org.billingEmail, subject: "50 zusätzliche Reservierungen gutgeschrieben" });
  });

  it("never lists the refund of a payment that was not for a pack", async () => {
    const refund = event("charge.refunded", charge({ paymentIntent: stripeId("pi"), amount: 800, amountRefunded: 800 }));
    expect((await deliver(refund)).body).toMatchObject({ ignored: true });
    await billing.cron.runBillingCron(new Date(Date.now() + 25 * HOUR_MS));
    expect(await eventRow(refund.id)).toMatchObject({ status: "ignored" });
  });
});

describe("events of a connected account", () => {
  it("never touch the credits an organisation bought from us", async () => {
    const org = await orgWithOtherCredits();
    const pack = packPayment(org.id);
    await deliver(pack.purchase());
    const account = "acct_test_connected";
    const foreign = { ...pack.refund(2000), account } as Stripe.Event;
    expect((await deliver(foreign)).body).toMatchObject({ ignored: true });
    expect(await balance(org.id)).toBe(OTHER + 100);
    const [row] = await db.select().from(schema.stripeEvents).where(eq(schema.stripeEvents.id, foreign.id));
    expect(row.accountId).toBe(account);
  });
});
