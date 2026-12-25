/** What a payment does to its event sign-up or activity booking (lib/payments/subjects.ts): it stands, or its place is free again. */
import { eq } from "drizzle-orm";
import { eventSignups, guests, resourceBookings } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { recordEvent, shortGuestName, type Tx } from "@/lib/events";
import { change } from "@/lib/events/diff";
import { queueActivityMail, queueSignupMail } from "@/lib/events/mail/guest-queue";
import type { AfterCommit } from "@/lib/payments/announce";
import type { Payment } from "@/lib/payments/store";
import type { TicketSubject } from "@/lib/payments/subjects";
import { bookingAuditLabel } from "@/lib/resource-admin";
import { dispatchActivityBooking, dispatchSignup } from "@/lib/webhooks";

type Of<T extends TicketSubject["type"]> = Extract<TicketSubject, { type: T }>;

const guestOf = async (tx: Tx, id: string) => (await tx.select().from(guests).where(eq(guests.id, id)).limit(1))[0] ?? null;

/** The guest has paid: confirmed, with the mail, the entry in the log and the webhooks of a new booking. */
export async function ticketPaid(tx: Tx, subject: TicketSubject, payment: Payment, after: AfterCommit, now: Date): Promise<void> {
  if (subject.type === "signup") return signupPaid(tx, subject, after, now);
  const { row: before, resource } = subject;
  const [row] = await tx
    .update(resourceBookings)
    .set({ status: "confirmed", waitingFor: null, updatedAt: now })
    .where(eq(resourceBookings.id, before.id))
    .returning();
  const guest = await guestOf(tx, row.guestId);
  await recordEvent(
    { guest },
    {
      action: "resource.booking.paid",
      restaurantId: row.restaurantId,
      entity: { type: "resource_booking", id: row.id, label: bookingAuditLabel(guest, resource.name, row.startsAt) },
      changes: change("status", before.status, row.status),
      realtime: { date: dateStrInTz(row.startsAt) },
      mail: { kind: "resource.booking", entityId: row.id, dedupe: "paid" },
    },
    tx,
  );
  await queueActivityMail(tx, "activity.confirmed", row, { now });
  // One that was accepted is known as a request.
  after.push(() => dispatchActivityBooking(row.restaurantId, { resource, guest }, payment.invitedAt ? before : null, row, "guest"));
}

async function signupPaid(tx: Tx, { row: before, event }: Of<"signup">, after: AfterCommit, now: Date): Promise<void> {
  const [row] = await tx
    .update(eventSignups)
    .set({ status: "confirmed", waitingFor: null, updatedAt: now })
    .where(eq(eventSignups.id, before.id))
    .returning();
  await recordEvent(
    { guest: { firstName: row.firstName, lastName: row.lastName } },
    {
      action: "event.signup.paid",
      restaurantId: event.restaurantId,
      entity: { type: "event_signup", id: row.id, label: `${shortGuestName(row)}, ${event.title}` },
      changes: change("status", before.status, row.status),
      mail: { kind: "event.signup", entityId: row.id },
    },
    tx,
  );
  await queueSignupMail(tx, "signup.confirmed", event.restaurantId, event, row, { now });
  after.push(() => dispatchSignup(event.restaurantId, event, null, row, "guest"));
}

/** Not paid in time, or the restaurant's account took nothing. Of a booking nobody has heard; a request with a yes is told to both sides. */
export async function ticketLetsGo(tx: Tx, subject: TicketSubject, payment: Payment, after: AfterCommit, now: Date): Promise<void> {
  const gone = { status: "cancelled" as const, waitingFor: null, updatedAt: now };
  if (subject.type === "signup") {
    const { row, event } = subject;
    await tx.update(eventSignups).set(gone).where(eq(eventSignups.id, row.id));
    await recordEvent(
      { system: "system" },
      {
        action: "event.signup.expired",
        restaurantId: event.restaurantId,
        entity: { type: "event_signup", id: row.id, label: `${shortGuestName(row)}, ${event.title}` },
      },
      tx,
    );
    return;
  }
  const { row: before, resource } = subject;
  const invited = payment.invitedAt !== null;
  const [row] = await tx.update(resourceBookings).set(gone).where(eq(resourceBookings.id, before.id)).returning();
  const guest = await guestOf(tx, row.guestId);
  await recordEvent(
    { system: "system" },
    {
      action: "resource.booking.expired",
      restaurantId: row.restaurantId,
      entity: { type: "resource_booking", id: row.id, label: bookingAuditLabel(guest, resource.name, row.startsAt) },
      realtime: { date: dateStrInTz(row.startsAt) },
      mail: invited ? { kind: "booking.unpaid", entityId: row.id, payload: { of: "activity" } } : null,
    },
    tx,
  );
  if (!invited) return;
  await queueActivityMail(tx, "activity.unpaid", row, { now });
  after.push(() => dispatchActivityBooking(row.restaurantId, { resource, guest }, before, row));
}
