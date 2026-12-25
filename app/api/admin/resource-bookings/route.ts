import { type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { withPayments } from "@/lib/payments/summary";
import {
  resourceBookings,
  resourceBookingStatusEnum,
  resources,
  guests,
} from "@/lib/db/schema";
import { and, asc, count, desc, eq, getTableColumns, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { archivedBookingRefusal } from "@/lib/permissions/tenant";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { resourceLocks } from "@/lib/availability";
import {
  addDaysStr,
  dateStrInTz,
  fromDateTimeLocalValue,
  isDateStr,
  zonedMidnight,
} from "@/lib/dates";
import { recordEvent, initial } from "@/lib/events";
import { queueActivityMail } from "@/lib/events/mail/guest-queue";
import { isPlaceholderEmail, phoneOnlyGuestEmail, PLACEHOLDER_EMAIL_DOMAIN } from "@/lib/guest-placeholder";
import {
  BOOKING_TIME_WARNINGS,
  bookingAuditLabel,
  bookingGuestView,
  bookingTimeProblemFor,
  hasMailAddress,
  noUnitFree,
} from "@/lib/resource-admin";
import { computeResourcePriceCents } from "@/lib/resource-pricing";
import { matchesSearch, parseSearch } from "@/lib/search";
import { inHouseBlock, loadHouseBlocks } from "@/lib/resource-event-blocks";
import { dispatchActivityBooking } from "@/lib/webhooks";

const STATUSES: readonly string[] = resourceBookingStatusEnum.enumValues;
type Status = (typeof resourceBookingStatusEnum.enumValues)[number];

/** Digits with the usual separators, at least five digits; empty is "none given". */
function isPhoneNumber(value: string): boolean {
  const v = value.trim();
  if (v === "") return true;
  return /^\+?[0-9 ()\/.\-]+$/.test(v) && v.replace(/\D/g, "").length >= 5;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** `from` / `to`: a restaurant day (YYYY-MM-DD) or an instant (ISO 8601). */
function boundary(value: string, endOfDay: boolean): Date | null {
  if (isDateStr(value)) return zonedMidnight(endOfDay ? addDaysStr(value, 1) : value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

const wholeNumber = (value: string) => (/^\d{1,6}$/.test(value) ? Number(value) : null);

const invalid = (parameter: string, error: string) => apiError("INVALID_PARAMETER", { error, parameter });

/**
 * Activity bookings of the restaurant.
 *
 *   from, to     restaurant days (YYYY-MM-DD, both included) or instants; a
 *                booking belongs to the time it starts at
 *   status       one status or several, separated by commas
 *   resourceId   one activity
 *   q            part of the guest's name
 *   order        asc (soonest first, the default) or desc
 *   limit        1 to 200, default 50
 *   offset       for "load more"
 *
 * Answers `{ bookings, total, limit, offset, openRequests }`. `total` counts
 * what the filters match; `openRequests` counts requests of the whole
 * restaurant that nobody has answered yet and that are not over.
 *
 * The guest on a booking is the name; with `guests.read` also e-mail address
 * and phone number. The guest row itself is never sent.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize("resources.bookings.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const sp = request.nextUrl.searchParams;

  const conds = [eq(resourceBookings.restaurantId, restaurantId)];

  const fromParam = sp.get("from");
  if (fromParam) {
    const from = boundary(fromParam, false);
    if (!from) return invalid("from", "Der Beginn des Zeitraums ist kein gültiges Datum.");
    conds.push(gte(resourceBookings.startsAt, from));
  }
  const toParam = sp.get("to");
  if (toParam) {
    const to = boundary(toParam, true);
    if (!to) return invalid("to", "Das Ende des Zeitraums ist kein gültiges Datum.");
    conds.push(isDateStr(toParam) ? lt(resourceBookings.startsAt, to) : sql`${resourceBookings.startsAt} <= ${to}`);
  }
  if (fromParam && toParam && isDateStr(fromParam) && isDateStr(toParam) && fromParam > toParam) {
    return invalid("to", "Das Ende des Zeitraums liegt vor seinem Beginn.");
  }

  const statusParam = sp.get("status");
  if (statusParam) {
    const wanted = statusParam.split(",").map((s) => s.trim()).filter(Boolean);
    if (wanted.length === 0 || wanted.some((s) => !STATUSES.includes(s))) {
      return invalid("status", "Diesen Status gibt es nicht.");
    }
    conds.push(inArray(resourceBookings.status, wanted as Status[]));
  }

  const resourceId = sp.get("resourceId");
  if (resourceId) {
    if (!isUuid(resourceId)) return invalid("resourceId", "Diese Aktivität gibt es nicht.");
    conds.push(eq(resourceBookings.resourceId, resourceId));
  }

  let limit = DEFAULT_LIMIT;
  const limitParam = sp.get("limit");
  if (limitParam !== null) {
    const n = wholeNumber(limitParam);
    if (n === null || n < 1 || n > MAX_LIMIT) {
      return invalid("limit", `Die Anzahl muss zwischen 1 und ${MAX_LIMIT} liegen.`);
    }
    limit = n;
  }
  let offset = 0;
  const offsetParam = sp.get("offset");
  if (offsetParam !== null) {
    const n = wholeNumber(offsetParam);
    if (n === null) return invalid("offset", "Der Startpunkt der Liste ist ungültig.");
    offset = n;
  }
  const orderParam = sp.get("order") ?? "asc";
  if (orderParam !== "asc" && orderParam !== "desc") {
    return invalid("order", "Die Sortierung ist ungültig.");
  }

  // Names are matched the way staff type them ("muller" finds Müller), which
  // the database cannot do by itself: the guests who have bookings here are
  // few, so they are matched in code and the list is filtered by their ids.
  const q = (sp.get("q") ?? "").trim();
  if (q.length > 100) return invalid("q", "Der Suchbegriff ist zu lang.");
  if (q) {
    const query = parseSearch(q);
    const bookedGuests = await db
      .selectDistinct({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName })
      .from(resourceBookings)
      .innerJoin(guests, eq(resourceBookings.guestId, guests.id))
      .where(eq(resourceBookings.restaurantId, restaurantId));
    const ids = bookedGuests.filter((g) => matchesSearch(query, [g.firstName, g.lastName])).map((g) => g.id);
    if (ids.length === 0) {
      return Response.json({ bookings: [], total: 0, limit, offset, openRequests: await openRequests(restaurantId) });
    }
    conds.push(inArray(resourceBookings.guestId, ids));
  }

  const direction = orderParam === "asc" ? asc : desc;
  const [rows, [{ total }], open] = await Promise.all([
    db
      .select({
        booking: resourceBookings,
        resource: {
          id: resources.id,
          name: resources.name,
          maxPartySize: resources.maxPartySize,
          isActive: resources.isActive,
        },
        guest: {
          id: guests.id,
          firstName: guests.firstName,
          lastName: guests.lastName,
          email: guests.email,
          phone: guests.phone,
        },
      })
      .from(resourceBookings)
      .leftJoin(resources, eq(resourceBookings.resourceId, resources.id))
      .leftJoin(guests, eq(resourceBookings.guestId, guests.id))
      .where(and(...conds))
      .orderBy(direction(resourceBookings.startsAt), direction(resourceBookings.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(resourceBookings).where(and(...conds)),
    openRequests(restaurantId),
  ]);

  return Response.json({
    bookings: await withPayments(rows.map((r) => ({
      ...r.booking,
      resource: r.resource,
      guest: bookingGuestView(ctx, r.guest),
      // Whether a mail can reach the guest: the page says so before staff
      // cancel, also for a role that does not see the address.
      guestHasEmail: hasMailAddress(r.guest),
    })), "activity"),
    total,
    limit,
    offset,
    openRequests: open,
  });
}

/** Requests nobody has answered yet and that are not over. One that waits for its payment waits for the guest. */
async function openRequests(restaurantId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(resourceBookings)
    .where(
      and(
        eq(resourceBookings.restaurantId, restaurantId),
        eq(resourceBookings.status, "pending"),
        isNull(resourceBookings.waitingFor),
        gt(resourceBookings.endsAt, new Date()),
      ),
    );
  return row?.n ?? 0;
}

// ─── Staff enter a booking ──────────────────────────────────────────

const createSchema = z.object({
  resourceId: z.string().uuid("Bitte eine Aktivität wählen."),
  // An instant (ISO 8601 with a zone) or "YYYY-MM-DDTHH:MM" in restaurant time.
  startsAt: z.string().min(1, "Bitte Datum und Uhrzeit angeben."),
  endsAt: z.string().optional(),
  durationMinutes: z
    .number()
    .int("Bitte ganze Minuten angeben.")
    .min(5, "Mindestens 5 Minuten")
    .max(1440, "Höchstens 24 Stunden")
    .optional(),
  partySize: z.number().int("Bitte eine ganze Zahl angeben.").min(1, "Mindestens 1 Person").max(200, "Höchstens 200 Personen"),
  firstName: z.string().trim().min(1, "Vorname ist erforderlich").max(100, "Höchstens 100 Zeichen"),
  lastName: z.string().trim().min(1, "Nachname ist erforderlich").max(100, "Höchstens 100 Zeichen"),
  email: z
    .string()
    .trim()
    .max(254, "Die E-Mail-Adresse ist zu lang.")
    .refine((v) => v === "" || z.string().email().safeParse(v).success, "Bitte eine gültige E-Mail-Adresse eingeben.")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(50, "Die Telefonnummer ist zu lang.")
    .refine(isPhoneNumber, "Bitte eine gültige Telefonnummer eingeben.")
    .optional(),
  notes: z.string().max(1000, "Höchstens 1000 Zeichen").nullable().optional(),
  /** false: no confirmation mail although the guest has an address. */
  notifyGuest: z.boolean().optional(),
  /** true: enter the booking although no unit is free in that time. */
  force: z.boolean().optional(),
});

function instant(value: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return fromDateTimeLocalValue(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The stored address of a guest known by name only; the same name finds the same guest. */
function nameOnlyGuestEmail(firstName: string, lastName: string): string {
  const name = `${lastName} ${firstName}`
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `name-${name || "gast"}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

/**
 * Staff enter a booking (by phone, at the counter). This is also the way to
 * book an activity that is not offered online.
 *
 * Needs the activity, the start, the end or a duration, the number of
 * persons and the guest's name. E-mail address and phone number are
 * optional. The booking is confirmed at once.
 *
 * Refused: more persons than the activity allows (400), an activity that is
 * switched off (409 RESOURCE_INACTIVE), no free unit in that time (409
 * RESOURCE_FULL; `force: true` enters it anyway). A time outside the opening
 * hours, off the booking grid or during an event that takes the whole house
 * is accepted and reported in `warnings`: staff may know better than the
 * booking page.
 *
 * With an e-mail address the guest gets the booking confirmation, unless
 * `notifyGuest` is false. `guestNotified` says whether it went out.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("resources.bookings.update");
  if (ctx instanceof Response) return ctx;
  // An archived restaurant takes no new booking; the ones it has can still
  // be changed and cancelled (PATCH /api/admin/resource-bookings/[id]).
  const archived = archivedBookingRefusal(ctx.restaurant);
  if (archived) return archived;
  const { restaurantId } = ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;

  const startsAt = instant(data.startsAt);
  if (!startsAt) return validationError({ startsAt: "Bitte ein gültiges Datum mit Uhrzeit angeben." });
  let endsAt: Date | null;
  if (data.endsAt) {
    endsAt = instant(data.endsAt);
    if (!endsAt) return validationError({ endsAt: "Bitte ein gültiges Ende angeben." });
  } else if (data.durationMinutes !== undefined) {
    endsAt = new Date(startsAt.getTime() + data.durationMinutes * 60_000);
  } else {
    return validationError({ durationMinutes: "Bitte die Dauer oder das Ende angeben." });
  }
  // Staff are not held to the offered lengths, but a booking is entered to
  // the minute: seconds were stored as sent and then blocked the next slot.
  if (startsAt.getTime() % 60_000 !== 0) {
    return validationError({ startsAt: "Bitte den Beginn auf die Minute genau angeben, ohne Sekunden." });
  }
  if (endsAt.getTime() % 60_000 !== 0) {
    return validationError({ endsAt: "Bitte das Ende auf die Minute genau angeben, ohne Sekunden." });
  }
  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  if (durationMinutes <= 0) return validationError({ endsAt: "Das Ende muss nach dem Beginn liegen." });
  if (durationMinutes > 1440) return validationError({ endsAt: "Eine Buchung darf höchstens 24 Stunden dauern." });

  const [resource] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, data.resourceId), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  if (!resource) return validationError({ resourceId: "Diese Aktivität gibt es nicht mehr." });
  if (!resource.isActive) return apiError("RESOURCE_INACTIVE");
  if (data.partySize > resource.maxPartySize) {
    return validationError({
      partySize: `Für diese Aktivität sind höchstens ${resource.maxPartySize} Personen möglich.`,
    });
  }

  // Who the guest is: by e-mail address, else by phone number and name,
  // else by the name alone (lib/guest-placeholder.ts).
  const givenEmail = (data.email ?? "").toLowerCase();
  const givenPhone = data.phone ?? "";
  const hasEmail = !!givenEmail && !isPlaceholderEmail(givenEmail);
  const guestEmail = hasEmail
    ? givenEmail
    : (phoneOnlyGuestEmail(givenPhone, data.firstName, data.lastName) ??
      nameOnlyGuestEmail(data.firstName, data.lastName));

  const priceCents = computeResourcePriceCents({
    priceMode: resource.priceMode,
    priceCents: resource.priceCents,
    durationMinutes,
    partySize: data.partySize,
  });
  const candidate = { startsAt, endsAt };

  const guestNotified = hasEmail && data.notifyGuest !== false;

  class Full extends Error {}
  let created: { booking: typeof resourceBookings.$inferSelect; guest: typeof guests.$inferSelect };
  try {
    created = await db.transaction(async (tx) => {
      // One booking at a time per activity and day it touches, as on the booking page,
      // so the count below and the insert belong together.
      for (const lock of resourceLocks(resource, candidate)) await tx.execute(lock);
      if (!data.force && (await noUnitFree(tx, resource, candidate))) throw new Full();

      // A guest who is already known keeps the stored name; a phone number
      // for a guest who had none is added.
      const [guestRow] = await tx
        .insert(guests)
        .values({
          restaurantId,
          firstName: data.firstName,
          lastName: data.lastName,
          email: guestEmail,
          phone: givenPhone,
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: { updatedAt: new Date() },
        })
        .returning(getTableColumns(guests));
      let guest = guestRow;
      if (givenPhone && !guest.phone) {
        const [withPhone] = await tx
          .update(guests)
          .set({ phone: givenPhone, updatedAt: new Date() })
          .where(and(eq(guests.id, guest.id), eq(guests.restaurantId, restaurantId)))
          .returning();
        if (withPhone) guest = withPhone;
      }

      const [booking] = await tx
        .insert(resourceBookings)
        .values({
          restaurantId,
          resourceId: resource.id,
          guestId: guest.id,
          startsAt,
          endsAt,
          partySize: data.partySize,
          status: "confirmed",
          priceCents,
          notes: data.notes?.trim() || null,
          source: "phone",
        })
        .returning();

      await recordEvent(
        ctx,
        {
          action: "resource.booking.created",
          entity: {
            type: "resource_booking",
            id: booking.id,
            label: bookingAuditLabel(guest, resource.name, startsAt),
          },
          summary: `Buchung eingetragen: ${bookingAuditLabel(guest, resource.name, startsAt)}`,
          changes: initial(booking, ["status", "partySize"]),
          meta: { source: "staff", ...(data.force ? { forced: true } : {}) },
          realtime: { date: dateStrInTz(startsAt) },
        },
        tx,
      );
      if (guestNotified) await queueActivityMail(tx, "activity.confirmed", booking);
      return { booking, guest };
    });
  } catch (err) {
    if (err instanceof Full) return apiError("RESOURCE_FULL");
    console.error("entering a resource booking failed", err);
    return apiError("INTERNAL_ERROR");
  }

  const { booking, guest } = created;
  dispatchActivityBooking(restaurantId, { resource, guest }, null, booking);

  // Outside the hours or off the grid: said, not refused.
  const warnings: { code: string; message: string }[] = [];
  try {
    const problem = await bookingTimeProblemFor(resource, startsAt, endsAt);
    if (problem) warnings.push({ code: problem.toUpperCase(), message: BOOKING_TIME_WARNINGS[problem] });
  } catch (err) {
    console.error("checking the opening hours of a resource booking failed", err);
  }
  // An event that takes the whole house: the booking page offers no
  // activity in that time. Staff may know better, and are told (LG-08).
  try {
    if (inHouseBlock(await loadHouseBlocks(restaurantId, startsAt, endsAt), startsAt, endsAt)) {
      warnings.push({
        code: "EVENT_WHOLE_HOUSE",
        message: "In dieser Zeit findet eine Veranstaltung statt, die das ganze Haus belegt.",
      });
    }
  } catch (err) {
    console.error("checking the events around a resource booking failed", err);
  }

  return Response.json(
    {
      ...booking,
      resource: {
        id: resource.id,
        name: resource.name,
        maxPartySize: resource.maxPartySize,
        isActive: resource.isActive,
      },
      guest: bookingGuestView(ctx, guest),
      guestHasEmail: hasEmail,
      warnings,
      guestNotified,
    },
    { status: 201 },
  );
}
