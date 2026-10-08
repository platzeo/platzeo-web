/**
 * What the admin routes for activities share: the opening windows of a day,
 * the free-unit rule, the guest as a booking shows it, and the mails the
 * restaurant causes (a booking confirmed, a booking cancelled, a request
 * declined).
 *
 * Server only. The pure parts live in lib/resource-slots.ts.
 */
import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { guests, resourceBlocks, resourceBookings, resources, restaurants } from "@/lib/db/schema";
import { countResourceConflicts, resourceBlockConflicts } from "@/lib/availability";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import { withRestaurantBrand } from "@/lib/email/brand";
import { sendMail } from "@/lib/email/transport";
import { formatEmailDate, resourceBookingConfirmedHtml } from "@/lib/email/templates";
import { sendResourceBookingCancelledByRestaurantEmail } from "@/lib/email/resource-booking-cancelled";
import { displayEmail, isPlaceholderEmail } from "@/lib/guest-placeholder";
import { newResourceBookingManageUrl } from "@/lib/manage-links";
import { guestLangOf, withGuestLang } from "@/lib/guest-language";
import type { Permission } from "@/lib/permissions/catalogue";
import { loadResourceDay } from "@/lib/resource-hours";
import { bookingDays, bookingInstantProblem, type BookingTimeProblem } from "@/lib/resource-slots";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | Tx;

type Resource = typeof resources.$inferSelect;
type Booking = typeof resourceBookings.$inferSelect;
type Guest = typeof guests.$inferSelect;

// ─── Opening windows ────────────────────────────────────────────────

/**
 * Does this time lie inside the opening hours and on the grid of the
 * activity? Reads the same windows as the booking page
 * (lib/resource-hours.ts). A start after midnight may belong to a window
 * that opened the evening before, so that day is read as well.
 */
export async function bookingTimeProblemFor(
  resource: Pick<
    Resource,
    | "id"
    | "restaurantId"
    | "useRestaurantHours"
    | "slotIntervalMinutes"
    | "minDurationMinutes"
    | "maxDurationMinutes"
  >,
  startsAt: Date,
  endsAt: Date,
): Promise<BookingTimeProblem | null> {
  const days = bookingDays(startsAt);
  const loaded = await Promise.all(days.map((date) => loadResourceDay(resource, date)));
  const windows = new Map(days.map((date, i) => [date, loaded[i].closedDay ? [] : loaded[i].windows]));
  return bookingInstantProblem(resource, startsAt, endsAt, (date) => windows.get(date) ?? []);
}

/** What staff read when they enter a booking the booking page would not offer. */
export const BOOKING_TIME_WARNINGS: Record<BookingTimeProblem, string> = {
  closed: "An diesem Tag hat die Aktivität nicht geöffnet.",
  outside_hours: "Die Zeit liegt außerhalb der Öffnungszeiten der Aktivität.",
  off_grid: "Die Uhrzeit liegt nicht im Buchungsraster der Aktivität.",
  too_short: "Die Buchung ist kürzer als die Mindestdauer der Aktivität.",
  too_long: "Die Buchung ist länger als die Höchstdauer der Aktivität.",
};

// ─── Free units ─────────────────────────────────────────────────────

/**
 * True when no unit of the activity is free from `startsAt` to `endsAt`:
 * as many bookings as there are units overlap (with the buffer), or the
 * time is blocked. Same rule as the public book route; `exceptBookingId`
 * leaves the booking that is being changed out of the count.
 */
export async function noUnitFree(
  conn: DbOrTx,
  resource: Pick<Resource, "id" | "quantity" | "bufferMinutes">,
  candidate: { startsAt: Date; endsAt: Date },
  exceptBookingId?: string,
): Promise<boolean> {
  const bufferMs = resource.bufferMinutes * 60_000;
  const windowStart = new Date(candidate.startsAt.getTime() - bufferMs);
  const windowEnd = new Date(candidate.endsAt.getTime() + bufferMs);

  const nearby = await conn
    .select({ startsAt: resourceBookings.startsAt, endsAt: resourceBookings.endsAt })
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.resourceId, resource.id),
        sql`${resourceBookings.status} NOT IN ('cancelled', 'no_show')`,
        lt(resourceBookings.startsAt, windowEnd),
        gt(resourceBookings.endsAt, windowStart),
        ...(exceptBookingId ? [ne(resourceBookings.id, exceptBookingId)] : []),
      ),
    );
  if (countResourceConflicts(nearby, candidate, resource.bufferMinutes) >= Math.max(1, resource.quantity)) {
    return true;
  }

  const blocks = await conn
    .select({ startsAt: resourceBlocks.startsAt, endsAt: resourceBlocks.endsAt })
    .from(resourceBlocks)
    .where(
      and(
        eq(resourceBlocks.resourceId, resource.id),
        lt(resourceBlocks.startsAt, windowEnd),
        gt(resourceBlocks.endsAt, candidate.startsAt),
      ),
    );
  return blocks.some((b) => resourceBlockConflicts(b, candidate, resource.bufferMinutes));
}

// ─── What a booking shows ───────────────────────────────────────────

type Can = { can(permission: Permission): boolean };

export type BookingGuestView =
  | { id: string; firstName: string; lastName: string }
  | { id: string; firstName: string; lastName: string; email: string; phone: string };

/**
 * The guest on a booking: the name, and with `guests.read` e-mail address
 * and phone number. Never the whole row (notes, consent, counters), and a
 * placeholder address (a guest who gave none) is shown as empty.
 */
export function bookingGuestView(
  ctx: Can,
  guest: Pick<Guest, "id" | "firstName" | "lastName" | "email" | "phone"> | null,
): BookingGuestView | null {
  if (!guest) return null;
  const name = { id: guest.id, firstName: guest.firstName, lastName: guest.lastName };
  if (!ctx.can("guests.read")) return name;
  return { ...name, email: displayEmail(guest.email), phone: guest.phone ?? "" };
}

/** "A. Müller, Billardtisch, 12.10. 19:00 Uhr": how the audit log names a booking. */
export function bookingAuditLabel(
  guest: { firstName?: string | null; lastName?: string | null } | null | undefined,
  resourceName: string | null | undefined,
  startsAt: Date,
): string {
  const first = (guest?.firstName ?? "").trim();
  const last = (guest?.lastName ?? "").trim();
  const who = last ? (first ? `${first[0]}. ${last}` : last) : first || "Gast";
  const [, month, day] = dateStrInTz(startsAt).split("-");
  return `${who}, ${resourceName ?? "Aktivität"}, ${day}.${month}. ${timeStrInTz(startsAt)} Uhr`;
}

/** A booking that is still to come: open or confirmed, and not over yet. */
export function isComing(booking: Pick<Booking, "status" | "endsAt">, now: Date = new Date()): boolean {
  return (booking.status === "pending" || booking.status === "confirmed") && booking.endsAt > now;
}

// ─── Mails ──────────────────────────────────────────────────────────

export interface RestaurantForMail {
  /** The mail takes the restaurant's colour and logo by this. */
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  /** The restaurant's own address: an answer to a guest mail goes there. */
  email: string | null;
  bookingLanguage: string | null;
}

export async function loadRestaurantForMail(restaurantId: string): Promise<RestaurantForMail | null> {
  const [row] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      slug: restaurants.slug,
      phone: restaurants.phone,
      email: restaurants.email,
      bookingLanguage: restaurants.bookingLanguage,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return row ?? null;
}

type BookingForMail = Pick<Booking, "id" | "startsAt" | "endsAt" | "partySize" | "priceCents"> &
  Partial<Pick<Booking, "status" | "lang">>;
type GuestForMail = Pick<Guest, "firstName" | "lastName" | "email">;

/** Can this guest be written to at all? */
export function hasMailAddress(guest: Pick<Guest, "email"> | null | undefined): boolean {
  return !!guest && !isPlaceholderEmail(guest.email);
}

/**
 * "Buchung bestätigt" with a link to look at the booking and cancel it. The
 * link carries a new token; the one of an earlier mail keeps working.
 * Resolves to whether the mail went out, and never throws.
 */
export async function sendBookingConfirmedMail(
  restaurant: RestaurantForMail,
  resourceName: string,
  booking: BookingForMail,
  guest: GuestForMail,
): Promise<boolean> {
  if (!hasMailAddress(guest)) return false;
  try {
    // In the language the guest booked in; the restaurant's for a booking staff entered.
    const manageUrl = withGuestLang(await newResourceBookingManageUrl(restaurant.slug, booking.id), booking);
    const lang = guestLangOf(booking, restaurant.bookingLanguage);
    return await sendMail({
      to: guest.email,
      subject: lang === "en" ? `Booking confirmed – ${resourceName}` : `Buchung bestätigt – ${resourceName}`,
      html: await withRestaurantBrand(resourceBookingConfirmedHtml({
        lang,
        guestName: `${guest.firstName} ${guest.lastName}`.trim(),
        restaurantName: restaurant.name,
        restaurantPhone: restaurant.phone || "",
        resourceName,
        date: formatEmailDate(dateStrInTz(booking.startsAt), lang),
        time: timeStrInTz(booking.startsAt),
        endTime: timeStrInTz(booking.endsAt),
        partySize: booking.partySize,
        priceCents: booking.priceCents,
        manageUrl,
        pending: false,
      }), { restaurantId: restaurant.id }),
      fromName: restaurant.name,
      replyTo: restaurant.email,
    });
  } catch (err) {
    console.error("resource booking confirmation mail failed", err);
    return false;
  }
}

/**
 * "Ihre Buchung wurde storniert", or for a request that was still open "Ihre
 * Anfrage konnte nicht bestätigt werden": the guest never had a booking.
 * Which one is `declined`; left out, a booking row that is still `pending`
 * (the row as it was before it was cancelled or deleted) counts as a request.
 * Resolves to whether the mail went out.
 */
export async function sendBookingCancelledMail(
  restaurant: RestaurantForMail,
  resourceName: string,
  booking: BookingForMail,
  guest: GuestForMail,
  options: { declined?: boolean } = {},
): Promise<boolean> {
  if (!hasMailAddress(guest)) return false;
  return sendResourceBookingCancelledByRestaurantEmail({
    to: guest.email,
    guestName: `${guest.firstName} ${guest.lastName}`.trim(),
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone,
    restaurantId: restaurant.id,
    restaurantEmail: restaurant.email,
    resourceName,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    partySize: booking.partySize,
    lang: guestLangOf(booking, restaurant.bookingLanguage),
    declined: options.declined ?? booking.status === "pending",
  });
}

// ─── Bookings of an activity that are still to come ─────────────────

/** Open and confirmed bookings of an activity that have not ended, with their guests. */
export async function comingBookingsOf(restaurantId: string, resourceId: string, now: Date = new Date()) {
  return db
    .select({ booking: resourceBookings, guest: guests })
    .from(resourceBookings)
    .innerJoin(guests, eq(resourceBookings.guestId, guests.id))
    .where(
      and(
        eq(resourceBookings.restaurantId, restaurantId),
        eq(resourceBookings.resourceId, resourceId),
        inArray(resourceBookings.status, ["pending", "confirmed"]),
        gt(resourceBookings.endsAt, now),
      ),
    )
    .orderBy(resourceBookings.startsAt);
}
