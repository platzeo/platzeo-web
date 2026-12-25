/** Activities that are paid online: the terms, and the link to pay once the restaurant has said yes to a request. */
import { and, eq, inArray, ne } from "drizzle-orm";
import { guestPayments, guests, resourceBookings, restaurants, type resources } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { queueActivityMail } from "@/lib/events/mail/guest-queue";
import { guestLangOf } from "@/lib/guest-language";
import { paymentAccountOf, type PaymentAccount } from "@/lib/payments/account";
import { canCharge } from "@/lib/payments/account-state";
import { payUntil } from "@/lib/payments/after-yes";
import { openPayment } from "@/lib/payments/booking";
import { paymentsConfigured } from "@/lib/payments/config";
import type { AcceptedTerms, PaymentLang } from "@/lib/payments/guarantee";
import { paymentOf } from "@/lib/payments/store";
import type { TicketSubject } from "@/lib/payments/subjects";
import { bookingLink, type PaymentLink } from "@/lib/payments/token";
import { bookingAuditLabel, hasMailAddress } from "@/lib/resource-admin";
import { computeResourcePriceCents } from "@/lib/resource-pricing";
import { hashToken } from "@/lib/security";
import { isSmallBusiness } from "./settings";
import { ticketTerms } from "./terms";

type Booking = typeof resourceBookings.$inferSelect;
type Resource = typeof resources.$inferSelect;
type Guest = typeof guests.$inferSelect;

/** The least a guest pays for it. */
export const smallestPrice = (r: Pick<Resource, "priceMode" | "priceCents" | "minDurationMinutes">): number =>
  computeResourcePriceCents({ priceMode: r.priceMode, priceCents: r.priceCents, durationMinutes: r.minDurationMinutes, partySize: 1 });

export function activityTerms(
  resource: Pick<Resource, "name" | "priceMode" | "cancellationHours">,
  booking: Pick<Booking, "startsAt" | "partySize" | "priceCents">,
  { lang, smallBusiness, now }: { lang: PaymentLang; smallBusiness: boolean; now: Date },
): AcceptedTerms {
  const { startsAt: start, partySize, priceCents: cents } = booking;
  const centsPerPerson = resource.priceMode === "per_person" ? Math.floor(cents / partySize) : 0;
  return ticketTerms({ title: resource.name, start, refundHours: resource.cancellationHours, partySize, cents, centsPerPerson, activity: true, smallBusiness, lang }, now);
}

/** The booking of this slot that the same browser is paying for, or has just paid. */
export async function ownActivityBooking(
  tx: Tx,
  browserKey: string,
  slot: Pick<Booking, "resourceId" | "startsAt" | "endsAt" | "partySize">,
): Promise<{ booking: Booking; guest: Guest; paymentLink: PaymentLink } | null> {
  const [row] = await tx
    .select({ booking: resourceBookings, guest: guests, payment: guestPayments })
    .from(resourceBookings)
    .innerJoin(guests, eq(guests.id, resourceBookings.guestId))
    .innerJoin(guestPayments, and(eq(guestPayments.subjectType, "activity"), eq(guestPayments.subjectId, resourceBookings.id)))
    .where(
      and(
        eq(resourceBookings.resourceId, slot.resourceId),
        eq(resourceBookings.startsAt, slot.startsAt),
        eq(resourceBookings.endsAt, slot.endsAt),
        eq(resourceBookings.partySize, slot.partySize),
        ne(resourceBookings.status, "cancelled"),
        eq(guestPayments.browserKeyHash, hashToken(browserKey)),
        inArray(guestPayments.status, ["open", "paid"]),
      ),
    )
    .limit(1);
  return row ? { booking: row.booking, guest: row.guest, paymentLink: bookingLink(row.payment) } : null;
}

export type ActivityInvitation = { terms: AcceptedTerms; account: PaymentAccount; until: Date; resource: Resource; guest: Guest };

/**
 * What the guest pays after this yes. Null: nothing, it is confirmed. As for
 * tables (lib/payments/after-yes.ts) it is asked once, and never of somebody
 * staff entered or who has no address. `no_account`: guests cannot pay right
 * now, so the restaurant decides how it wants its money.
 */
export async function activityInvitation(
  tx: Tx,
  { row, resource }: Extract<TicketSubject, { type: "activity" }>,
  partySize: number,
  guest: Guest | null,
  now: Date,
): Promise<ActivityInvitation | "no_account" | null> {
  if (resource.paymentMode !== "online" || row.priceCents <= 0 || row.source !== "online" || !guest || !hasMailAddress(guest)) return null;
  if (!paymentsConfigured()) return "no_account";
  const until = payUntil(row.startsAt, resource.payWithinHours, now);
  if (!until || (await paymentOf("activity", row.id, tx))) return null;
  const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.id, row.restaurantId));
  const account = await paymentAccountOf(restaurant.orgId, tx);
  if (!account || !canCharge(account)) return "no_account";
  const booking = { ...row, partySize, priceCents: priceFor(row, resource, partySize) };
  const order = { lang: guestLangOf(row, restaurant.bookingLanguage), smallBusiness: await isSmallBusiness(restaurant.orgId, tx), now };
  return { terms: activityTerms(resource, booking, order), account, until, resource, guest };
}

/** The price of a request whose number of people staff change with the yes. */
const priceFor = (row: Booking, resource: Resource, partySize: number) =>
  resource.priceMode === "per_person" && partySize !== row.partySize ? Math.floor(row.priceCents / row.partySize) * partySize : row.priceCents;

/** Written with the booking, which now waits for the payment. */
export async function inviteToPay(tx: Tx, invitation: ActivityInvitation, booking: Booking, by: EventBy, now: Date): Promise<void> {
  const { terms, account, until, resource, guest } = invitation;
  await openPayment(tx, {
    restaurantId: booking.restaurantId,
    subject: { type: "activity", id: booking.id },
    guestId: booking.guestId,
    terms,
    account,
    usable: true,
    invitedUntil: until,
    now,
  });
  await queueActivityMail(tx, "activity.invited", booking, { now });
  await recordEvent(
    by,
    {
      action: "resource.booking.invited",
      restaurantId: booking.restaurantId,
      entity: { type: "resource_booking", id: booking.id, label: bookingAuditLabel(guest, resource.name, booking.startsAt) },
      realtime: { date: dateStrInTz(booking.startsAt) },
    },
    tx,
  );
}
