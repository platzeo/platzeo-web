import { db, type Database } from "@/lib/db";
import { events, eventSignups, restaurants } from "@/lib/db/schema";
import { and, eq, like, sql } from "drizzle-orm";
import { apiError, isUuid } from "@/lib/api-errors";
import { EVENT_SLUG_TAKEN_MESSAGE, suggestEventSlug } from "@/lib/event-rules";
import { zonedParts } from "@/lib/dates";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import type { Tx } from "@/lib/events";
import { sendEventSignupConfirmedEmail } from "@/lib/email";
import { eventSignupManageUrl } from "@/lib/manage-links";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";

type Queryable = Database | Tx;

export const eventNotFound = () => apiError("NOT_FOUND", { error: "Veranstaltung nicht gefunden" });
export const signupNotFound = () => apiError("NOT_FOUND", { error: "Anmeldung nicht gefunden" });

/**
 * The event with this id in the caller's restaurant. An id that cannot be
 * one (`/events/abc`) is answered like one that does not exist.
 */
export async function loadEvent(id: string, restaurantId: string) {
  if (!isUuid(id)) return undefined;
  const [row] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, id), eq(events.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

/** Sign-ups that are not cancelled, and the persons they bring. */
export async function seatUsage(
  eventId: string,
  conn: Queryable = db,
): Promise<{ signups: number; persons: number }> {
  const [row] = await conn
    .select({
      signups: sql<number>`COUNT(*)::int`,
      persons: sql<number>`COALESCE(SUM(${eventSignups.partySize}), 0)::int`,
    })
    .from(eventSignups)
    .where(and(eq(eventSignups.eventId, eventId), sql`${eventSignups.status} != 'cancelled'`));
  return { signups: row?.signups ?? 0, persons: row?.persons ?? 0 };
}

/** What a guest mail needs to know about the restaurant. */
export async function restaurantForMail(restaurantId: string) {
  const [row] = await db
    .select({
      name: restaurants.name,
      slug: restaurants.slug,
      phone: restaurants.phone,
      email: restaurants.email,
      address: restaurants.address,
      city: restaurants.city,
      bookingLanguage: restaurants.bookingLanguage,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return row;
}

/** An address a guest mail can go to (staff may enter a sign-up without one). */
export function mailableAddress(email: string | null | undefined): string | null {
  const address = (email ?? "").trim();
  if (!address || !address.includes("@") || isPlaceholderEmail(address)) return null;
  return address;
}

/**
 * The confirmation a guest gets for a sign-up, the same one the booking page
 * sends: event, date with start and end, persons, price, the restaurant's address and the link
 * to look at the sign-up and cancel it. Resolves to whether a mail went out
 * (none without an address; a failure is logged and does not undo the change).
 * In the language the guest signed up in; the restaurant's for a sign-up
 * staff entered.
 */
export async function sendSignupConfirmation(
  restaurantId: string,
  event: Pick<typeof events.$inferSelect, "title" | "startsAt" | "endsAt" | "signupPriceCents">,
  signup: Pick<typeof eventSignups.$inferSelect, "id" | "email" | "firstName" | "lastName" | "partySize"> & {
    lang?: string | null;
  },
): Promise<boolean> {
  const to = mailableAddress(signup.email);
  if (!to) return false;
  const restaurant = await restaurantForMail(restaurantId);
  try {
    await sendEventSignupConfirmedEmail({
      to,
      guestName: `${signup.firstName} ${signup.lastName}`.trim(),
      restaurantName: restaurant?.name ?? "",
      restaurantPhone: restaurant?.phone || "",
      restaurantId,
      restaurantEmail: restaurant?.email,
      restaurantAddress: formatRestaurantAddress(restaurant?.address, restaurant?.city),
      eventTitle: event.title,
      eventStartsAt: event.startsAt,
      eventEndsAt: event.endsAt,
      partySize: signup.partySize,
      priceCents: event.signupPriceCents,
      manageUrl: restaurant ? withGuestLang(eventSignupManageUrl(restaurant.slug, signup.id), signup) : null,
      lang: guestLangOf(signup, restaurant?.bookingLanguage),
    });
    return true;
  } catch (err) {
    console.error("event signup mail failed", err);
    return false;
  }
}

/**
 * 409 for an address another event of the restaurant already has, with a
 * free one to offer ("weinabend-2027", then "weinabend-2").
 */
export async function slugTaken(restaurantId: string, slug: string, startsAt: Date): Promise<Response> {
  const stem = slug.replace(/[\\%_]/g, "\\$&");
  const rows = await db
    .select({ slug: events.slug })
    .from(events)
    .where(and(eq(events.restaurantId, restaurantId), like(events.slug, `${stem}%`)));
  const suggestion = suggestEventSlug(
    slug,
    rows.map((r) => r.slug),
    zonedParts(startsAt).year,
  );
  return apiError("SLUG_TAKEN", {
    error: EVENT_SLUG_TAKEN_MESSAGE,
    errors: { slug: EVENT_SLUG_TAKEN_MESSAGE },
    suggestion,
  });
}
