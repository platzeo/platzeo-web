import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  reservations,
  guests,
  tables as tablesSchema,
  restaurants,
  reservationManageTokens,
} from "@/lib/db/schema";
import { eq, and, or, sql, inArray, getTableColumns, gt, gte, lt, lte, desc } from "drizzle-orm";
import { authorize, type RestaurantContext } from "@/lib/permissions/authorize";
import { withMailFlag } from "@/lib/reservation-guest-mail";
import { createdMoments } from "@/lib/reservation-moments";
import { apiError, fieldErrors, readJson, validationError } from "@/lib/api-errors";
import {
  canSeeReservationDate,
  guestOnReservation,
  reservationWindow,
} from "@/lib/permissions/day-plan";
import { adminReservationApiSchema } from "@/lib/validations";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, recordReservationCreated } from "@/lib/events";
import {
  BookingConflictError,
  adjacentDates,
  bookingLock,
  datesInReach,
  relativeToDate,
  timeToMinutes,
  type MinuteInterval,
} from "@/lib/availability";
import { HOLDING_STATUSES, rightNow, tableBlock, tableBlockMessage } from "@/lib/table-state";
import { floorLock } from "@/lib/reservation-change";
import { syncTablesForReservation } from "@/lib/table-sync";
import {
  blockingParty,
  notFreeToSit,
  seatedParties,
  seatedPartyMessage,
  type SeatedParty,
} from "@/lib/seated-party";
import { cancelledRequestKinds } from "@/lib/reservation-declined";
import {
  WALKIN_GUEST_EMAIL,
  WALKIN_GUEST_FIRST_NAME,
  WALKIN_GUEST_LAST_NAME,
  isPlaceholderEmail,
  isWalkInEmail,
  phoneOnlyGuestEmail,
} from "@/lib/guest-placeholder";
import { matchesSearch, parseSearch } from "@/lib/search";
import { isDateStr, todayStr } from "@/lib/dates";
import { openRequestsWhere } from "@/lib/open-requests";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";
import { sendBookingConfirmedEmail, sendBookingPendingEmail } from "@/lib/email";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Two identical entries within this time are one entry sent twice. */
const DUPLICATE_WINDOW_MS = 15_000;

/** Most rows a search over all days returns. */
const SEARCH_LIMIT = 60;

/** "2026-10-08" → "08.10.2026" */
function formatDateDE(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y}`;
}

/**
 * `?q=` finds reservations by guest on any day: upcoming ones first, then
 * the most recent past ones. Without `reservations.read_all` the search
 * stays inside the day plan; without `guests.read` only names are matched.
 */
async function searchReservations(ctx: RestaurantContext, rawQuery: string) {
  const query = parseSearch(rawQuery.slice(0, 100));
  if (query.empty) return Response.json([]);
  const { restaurantId } = ctx;
  const withContact = ctx.can("guests.read");

  const people = await db
    .select({
      id: guests.id,
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
    })
    .from(guests)
    .where(eq(guests.restaurantId, restaurantId));
  const guestIds = people
    .filter((g) =>
      matchesSearch(
        query,
        withContact && !isPlaceholderEmail(g.email)
          ? [g.firstName, g.lastName, g.email]
          : [g.firstName, g.lastName],
        withContact ? g.phone : null,
      ),
    )
    .map((g) => g.id);
  if (guestIds.length === 0) return Response.json([]);

  const window = reservationWindow(ctx);
  const today = todayStr();
  const base = and(
    eq(reservations.restaurantId, restaurantId),
    inArray(reservations.guestId, guestIds.slice(0, 500)),
    ...(window ? [gte(reservations.date, window.from), lte(reservations.date, window.to)] : []),
  );
  const columns = { reservation: reservations, guest: guests, table: tablesSchema };
  const upcoming = await db
    .select(columns)
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(and(base, gte(reservations.date, today)))
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id)
    .limit(SEARCH_LIMIT);
  const past =
    upcoming.length < SEARCH_LIMIT
      ? await db
          .select(columns)
          .from(reservations)
          .leftJoin(guests, eq(reservations.guestId, guests.id))
          .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
          .where(and(base, sql`${reservations.date} < ${today}`))
          .orderBy(desc(reservations.date), desc(reservations.time), reservations.createdAt, reservations.id)
          .limit(SEARCH_LIMIT - upcoming.length)
      : [];

  const found = [...upcoming, ...past];
  const requestKinds = await cancelledRequestsAmong(restaurantId, found.map((r) => r.reservation));
  return Response.json(
    found.map((r) => ({
      ...r.reservation,
      declined: requestKinds.get(r.reservation.id) === "declined",
      withdrawn: requestKinds.get(r.reservation.id) === "withdrawn",
      guest: withMailFlag(guestOnReservation(ctx, r.guest), r.guest),
      table: r.table,
    })),
  );
}

/** Most open requests one answer lists; a restaurant with more has another problem. */
const OPEN_REQUESTS_LIMIT = 500;

/**
 * `?requests=open`: every request that still waits for an answer, for today
 * and every later day, the earliest visit first. The bell, the dashboard
 * figure and the request filter of the list all read this one answer, so
 * they cannot disagree, and a request for next week is not overlooked
 * because nobody happened to open that day. Without `reservations.read_all`
 * the answer stays inside the day plan. The staff app gets the same number
 * from the dashboard and the upcoming route (lib/open-requests.ts).
 */
async function openRequests(ctx: RestaurantContext) {
  const rows = await db
    .select({ reservation: reservations, guest: guests, table: tablesSchema })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(openRequestsWhere(ctx))
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id)
    .limit(OPEN_REQUESTS_LIMIT);
  return Response.json(
    rows.map((r) => ({
      ...r.reservation,
      declined: false,
      withdrawn: false,
      guest: withMailFlag(guestOnReservation(ctx, r.guest), r.guest),
      table: r.table,
    })),
  );
}

/**
 * Of these reservations, the cancelled ones that never were more than a
 * request: declined by the restaurant, or withdrawn by the guest or by expiry.
 */
function cancelledRequestsAmong(restaurantId: string, rows: { id: string; status: string }[]) {
  return cancelledRequestKinds(
    restaurantId,
    rows.filter((r) => r.status === "cancelled").map((r) => r.id),
  );
}

export async function GET(request: NextRequest) {
  const ctx = await authorize("reservations.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const q = request.nextUrl.searchParams.get("q");
  if (q !== null) return searchReservations(ctx, q);

  const requests = request.nextUrl.searchParams.get("requests");
  if (requests !== null) {
    if (requests !== "open") {
      return apiError("INVALID_PARAMETER", {
        error: "Für requests ist nur der Wert „open“ möglich.",
        parameter: "requests",
      });
    }
    return openRequests(ctx);
  }

  const date = request.nextUrl.searchParams.get("date");
  if (!date) {
    return apiError("MISSING_PARAMETER", { error: "Bitte geben Sie ein Datum an (date)." });
  }
  // A real calendar day. Anything else used to reach the database, which
  // answered with an error (500) or read the start of the string as a day.
  if (!isDateStr(date)) {
    return apiError("INVALID_PARAMETER", {
      error: "Das Datum muss ein Kalendertag im Format JJJJ-MM-TT sein (date).",
      parameter: "date",
    });
  }
  // Day plan: without reservations.read_all only today is visible.
  if (!canSeeReservationDate(ctx, date)) {
    return Response.json([]);
  }

  // `include=seated` with today's date: the day's list and, with it, every
  // party that is still seated from an earlier day. A service that runs past
  // midnight has guests at its tables whose reservation is dated yesterday;
  // they are in the house until their visit is completed, at 00:14 and at
  // 06:10 alike (lib/seated-now.ts). Each row carries its own `date`, so the
  // caller can tell them apart. For any other day the parameter does
  // nothing: nobody is seated "still" on a day that is not today.
  const include = request.nextUrl.searchParams.get("include");
  if (include !== null && include !== "seated") {
    return apiError("INVALID_PARAMETER", {
      error: "Für include ist nur der Wert „seated“ möglich.",
      parameter: "include",
    });
  }
  const withStillSeated = include === "seated" && date === todayStr();

  const rows = await db
    .select({
      reservation: reservations,
      guest: guests,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(
      and(
        eq(reservations.restaurantId, restaurantId),
        withStillSeated
          ? or(
              eq(reservations.date, date),
              and(eq(reservations.status, "seated"), lt(reservations.date, date)),
            )
          : eq(reservations.date, date),
      ),
    )
    // The parties of earlier days first, then the day by time. Creation
    // time and id break ties, so two parties of one minute keep their order
    // with and without `include=seated` (the upcoming route does the same).
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id);

  const requestKinds = await cancelledRequestsAmong(restaurantId, rows.map((r) => r.reservation));
  const result = rows.map((r) => ({
    ...r.reservation,
    // "Abgelehnt" instead of "Storniert" in the admin (lib/reservation-declined.ts).
    declined: requestKinds.get(r.reservation.id) === "declined",
    // A request the guest cancelled or that ran out: it goes back to an
    // open request, not to a confirmed reservation.
    withdrawn: requestKinds.get(r.reservation.id) === "withdrawn",
    guest: withMailFlag(guestOnReservation(ctx, r.guest), r.guest),
    table: r.table,
  }));

  return Response.json(result);
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("reservations.create");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = adminReservationApiSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    // The schema's own sentence for an empty first name is English.
    if (errors.guestFirstName === "guestFirstName is required") {
      errors.guestFirstName = "Bitte geben Sie den Vornamen ein.";
    }
    return validationError(errors);
  }

  const { date, time, partySize } = parsed.data;
  const guestFirstName = parsed.data.guestFirstName.trim();
  const guestLastName = (parsed.data.guestLastName ?? "").trim();
  const source = parsed.data.source || "phone";
  const status = parsed.data.status || "confirmed";

  // Who the guest is. Staff may enter a caller with a name and a phone number
  // only; see lib/guest-placeholder.ts. A walk-in without an address or a
  // phone number is anonymous and shares one row; a walk-in staff typed a
  // contact for keeps who it is, like a caller (S3CA-1). A phone number too
  // short to count is refused as for any reservation, not dropped (S3CG-02).
  const givenEmail = (parsed.data.guestEmail ?? "").trim().toLowerCase();
  const givenPhone = (parsed.data.guestPhone ?? "").trim();
  const phoneKey = phoneOnlyGuestEmail(givenPhone, guestFirstName, guestLastName);
  let guestKind: "walkin" | "email" | "phone";
  let guestEmail: string;
  if (source === "walkin" && (!givenEmail || isWalkInEmail(givenEmail)) && !givenPhone) {
    guestKind = "walkin";
    guestEmail = WALKIN_GUEST_EMAIL;
  } else if (givenEmail && !isPlaceholderEmail(givenEmail)) {
    guestKind = "email";
    guestEmail = givenEmail;
  } else {
    const key = phoneKey;
    if (!key) {
      const message = "Bitte geben Sie eine E-Mail-Adresse oder eine Telefonnummer an";
      return validationError({ guestEmail: message, guestPhone: message }, { error: message });
    }
    guestKind = "phone";
    guestEmail = key;
  }

  // Resolve duration and buffer from restaurant settings if not provided
  const [restaurantRow] = await db
    .select({
      name: restaurants.name,
      slug: restaurants.slug,
      address: restaurants.address,
      city: restaurants.city,
      phone: restaurants.phone,
      email: restaurants.email,
      bookingLanguage: restaurants.bookingLanguage,
      defaultTurnoverMinutes: restaurants.defaultTurnoverMinutes,
      bufferMinutes: restaurants.bufferMinutes,
      turnoverByPartySize: restaurants.turnoverByPartySize,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  const turnoverByPartySize = restaurantRow?.turnoverByPartySize || {};
  const defaultTurnover = restaurantRow?.defaultTurnoverMinutes || 90;
  const durationMinutes =
    parsed.data.durationMinutes ||
    turnoverByPartySize[String(partySize)] ||
    defaultTurnover;
  const bufferMinutes =
    parsed.data.bufferMinutes ?? restaurantRow?.bufferMinutes ?? 15;

  const requestedTableId = parsed.data.tableId || null;
  // Every table of a combination, the one named as the table included.
  const joined = [...new Set([...(requestedTableId ? [requestedTableId] : []), ...(parsed.data.combinedTableIds || [])])];
  const requestedCombined = requestedTableId && joined.length > 1 ? joined : [];
  const requiredTagIds = parsed.data.requiredTagIds || [];

  // Cross-tenant write guard: every explicitly referenced table must belong
  // to this restaurant (mirrors the PATCH handler).
  if (joined.some((id) => !UUID_RE.test(id))) {
    return apiError("INVALID_TABLE");
  }

  const slotStart = timeToMinutes(time);
  const slot: MinuteInterval = {
    start: slotStart,
    end: slotStart + durationMinutes + bufferMinutes,
  };

  // The manage link of the confirmation mail; only its hash is stored.
  const manageToken = generateSecureToken(32);

  let created: {
    reservation: typeof reservations.$inferSelect;
    guest: typeof guests.$inferSelect;
    isNewGuest: boolean;
    duplicate: boolean;
    tablesChanged: boolean;
  };

  try {
    created = await db.transaction(async (tx) => {
      // Serialise with every other booking for this restaurant + date so the
      // conflict check and the insert are atomic. The check below also reads
      // the day before and the day after (a late party sits past midnight),
      // so those are locked too, in the same order as the online route.
      for (const day of adjacentDates(date)) await tx.execute(bookingLock(restaurantId, day));
      // A walk-in sits down now: nobody else at that table meanwhile.
      if (status === "seated") await tx.execute(floorLock(restaurantId));

      const allTables = await tx
        .select()
        .from(tablesSchema)
        .where(eq(tablesSchema.restaurantId, restaurantId));
      const tableById = new Map(allTables.map((t) => [t.id, t]));
      if (joined.some((id) => !tableById.has(id))) {
        throw new BookingConflictError("Invalid table", 400);
      }

      // Reservations that still hold a table on this date (lib/table-state.ts:
      // a completed, cancelled or no-show reservation holds nothing),
      // compared in integer minutes (unwrapped) so a booking that runs past
      // midnight is handled the same way as in the public booking flow. The
      // days around are read too: a party of the evening before may still be
      // seated, and a late slot runs into the morning.
      const dayReservations = relativeToDate(
        await tx
          .select({
            id: reservations.id,
            date: reservations.date,
            tableId: reservations.tableId,
            combinedTableIds: reservations.combinedTableIds,
            time: reservations.time,
            durationMinutes: reservations.durationMinutes,
          })
          .from(reservations)
          .where(
            and(
              eq(reservations.restaurantId, restaurantId),
              inArray(reservations.date, datesInReach(date)),
              inArray(reservations.status, [...HOLDING_STATUSES]),
            ),
          ),
        date,
      );

      const now = rightNow();
      const blockOf = (table: (typeof allTables)[number]) =>
        tableBlock({
          table,
          date,
          slot,
          dayReservations,
          bufferMinutes,
          turnoverMinutes: defaultTurnover,
          now,
        });

      let tableId = requestedTableId;
      // Who sits down now needs a table that is free now, whatever the time
      // of the reservation.
      let parties: SeatedParty[] | null = status === "seated" ? await seatedParties(tx, restaurantId) : null;
      const notFreeNow = (ids: string[]) =>
        status === "seated" && parties ? notFreeToSit(ids, parties, tableById) : null;

      if (tableId) {
        // Explicit table selected: every one that will be stored is free.
        const message = notFreeNow(joined);
        if (message) throw new BookingConflictError(message);
        for (const checkId of joined) {
          const table = tableById.get(checkId)!;
          const block = blockOf(table);
          if (!block) continue;
          // Name the party that sits there, as seating a reservation does
          // (S2CK-05); a walk-in at an occupied table is the common case.
          parties ??= await seatedParties(tx, restaurantId);
          const party = blockingParty(block, parties, table.id);
          throw new BookingConflictError(
            party ? seatedPartyMessage(party, table.name) : tableBlockMessage(block, table.name),
          );
        }
      } else {
        // No table selected: auto-assign the smallest fitting available table
        const usable = allTables.filter((t) => t.status !== "maintenance");

        const hasTagReq = requiredTagIds.length > 0;
        const hasAllTags = (t: (typeof allTables)[number]) => {
          const tableTags = (t.tags as string[] | null) || [];
          return requiredTagIds.every((id) => tableTags.includes(id));
        };

        const capacityMatches = usable
          .filter((t) => t.maxCapacity >= partySize && t.minCapacity <= partySize)
          .sort((a, b) => {
            // Prefer tag-matching tables when requiredTagIds is set,
            // then smallest fitting capacity.
            if (hasTagReq) {
              const ta = hasAllTags(a) ? 0 : 1;
              const tb = hasAllTags(b) ? 0 : 1;
              if (ta !== tb) return ta - tb;
            }
            return a.maxCapacity - b.maxCapacity;
          });

        // No single table is made for a party of this size (the group of
        // 14, the wedding of 60): the reservation is entered without a
        // table and staff assign tables or a combination afterwards.
        // Refusing it would leave staff no way to enter the group at all.
        for (const table of capacityMatches) {
          if (!blockOf(table) && !notFreeNow([table.id])) {
            tableId = table.id;
            break;
          }
        }

        if (!tableId && capacityMatches.length > 0) {
          throw new BookingConflictError(
            `Alle passenden Tische sind am ${formatDateDE(date)} um ${time.slice(0, 5)} Uhr bereits belegt`,
          );
        }
      }

      // Find or create the guest atomically. A guest who is already known
      // keeps the stored name: what staff typed must not rename somebody
      // with a history and a loyalty card. `updateGuest` says the caller
      // wants the profile changed to what was entered.
      const isWalkIn = guestKind === "walkin";
      const [guestRow] = await tx
        .insert(guests)
        .values({
          restaurantId,
          firstName: isWalkIn ? WALKIN_GUEST_FIRST_NAME : guestFirstName,
          lastName: isWalkIn ? WALKIN_GUEST_LAST_NAME : guestLastName,
          email: guestEmail,
          phone: isWalkIn ? "" : givenPhone,
        })
        .onConflictDoUpdate({
          target: [guests.restaurantId, guests.email],
          set: { updatedAt: new Date() },
        })
        .returning({
          ...getTableColumns(guests),
          inserted: sql<boolean>`(xmax = 0)`,
        });
      const { inserted, ...foundGuest } = guestRow;
      let guest: typeof guests.$inferSelect = foundGuest;

      if (!inserted && !isWalkIn) {
        const profile: Partial<typeof guests.$inferInsert> = {};
        if (parsed.data.updateGuest) {
          if (guestFirstName !== guest.firstName) profile.firstName = guestFirstName;
          if (guestLastName !== guest.lastName) profile.lastName = guestLastName;
          if (givenPhone && givenPhone !== guest.phone) profile.phone = givenPhone;
        } else if (givenPhone && !guest.phone) {
          // A number for a guest who had none is an addition, not a change.
          profile.phone = givenPhone;
        }
        if (Object.keys(profile).length > 0) {
          const [changed] = await tx
            .update(guests)
            .set({ ...profile, updatedAt: new Date() })
            .where(and(eq(guests.id, guest.id), eq(guests.restaurantId, restaurantId)))
            .returning();
          if (changed) guest = changed;
        }
      }

      // A second click on the button, or a request sent twice: the same
      // guest, slot and party size within a few seconds is the same entry.
      if (!isWalkIn) {
        const [twin] = await tx
          .select()
          .from(reservations)
          .where(
            and(
              eq(reservations.restaurantId, restaurantId),
              eq(reservations.guestId, guest.id),
              eq(reservations.date, date),
              eq(reservations.time, time),
              eq(reservations.partySize, partySize),
              inArray(reservations.status, [...HOLDING_STATUSES]),
              gt(reservations.createdAt, new Date(Date.now() - DUPLICATE_WINDOW_MS)),
            ),
          )
          .limit(1);
        if (twin) {
          return { reservation: twin, guest, isNewGuest: false, duplicate: true, tablesChanged: false };
        }
      }

      const [reservation] = await tx
        .insert(reservations)
        .values({
          restaurantId,
          guestId: guest.id,
          tableId,
          combinedTableIds: requestedCombined,
          date,
          time,
          partySize,
          durationMinutes,
          status,
          // A walk-in entered seated sits down now (lib/reservation-moments.ts).
          ...createdMoments(status),
          occasion: parsed.data.occasion || null,
          notes: parsed.data.notes || null,
          source,
        })
        .returning();

      if (guestKind === "email") {
        await tx.insert(reservationManageTokens).values({
          reservationId: reservation.id,
          token: hashToken(manageToken),
        });
      }

      // Counted like one that is set later, so taking it back adds up.
      if (status === "no_show") {
        await tx
          .update(guests)
          .set({ noShowCount: sql`${guests.noShowCount} + 1` })
          .where(eq(guests.id, guest.id));
      }

      // A party entered as seated (a walk-in) occupies its tables.
      const tablesChanged = await syncTablesForReservation(tx, restaurantId, null, reservation);

      await recordReservationCreated(ctx, { reservation, guest }, tx);

      return { reservation, guest, isNewGuest: inserted, duplicate: false, tablesChanged };
    });
  } catch (err) {
    if (err instanceof BookingConflictError) {
      return apiError(err.status === 400 ? "INVALID_TABLE" : "TABLE_NOT_AVAILABLE", {
        ...(err.status === 400 ? {} : { error: err.message }),
        status: err.status,
      });
    }
    throw err;
  }

  const { reservation, guest, isNewGuest } = created;

  if (created.duplicate) {
    return Response.json(
      { ...reservation, guest: withMailFlag(guestOnReservation(ctx, guest), guest), duplicate: true },
      { status: 200 },
    );
  }

  if (created.tablesChanged) {
    // The tables changed with it: the floor plan of every open client follows.
    await recordEvent(ctx, { action: "table.status", audit: false });
  }

  // The shared walk-in row is not a guest anybody signed up as.
  if (isNewGuest && guestKind !== "walkin") {
    dispatchWebhook({
      restaurantId,
      event: "guest.created",
      data: { guest },
    });
  }

  dispatchWebhook({
    restaurantId,
    event: "reservation.created",
    data: { reservation, guest },
  });

  // The guest hears about a reservation staff entered for them, the same way
  // as about one they made online. Not for walk-ins, not without an address,
  // and not when the caller opts out (`notifyGuest: false`).
  if (
    guestKind === "email" &&
    source !== "walkin" &&
    parsed.data.notifyGuest !== false &&
    (reservation.status === "confirmed" || reservation.status === "pending") &&
    restaurantRow
  ) {
    const emailParams = {
      guestEmail: guest.email,
      guestFirstName: guest.firstName,
      guestLastName: guest.lastName,
      restaurantName: restaurantRow.name,
      restaurantAddress: `${restaurantRow.address || ""}, ${restaurantRow.city || ""}`.replace(/^, |, $/g, ""),
      restaurantPhone: restaurantRow.phone || "",
      restaurantId,
      restaurantEmail: restaurantRow.email,
      date: reservation.date,
      time: reservation.time,
      partySize: reservation.partySize,
      manageUrl: `${appBaseUrl()}/${restaurantRow.slug}/manage?token=${encodeURIComponent(manageToken)}`,
      lang: restaurantRow.bookingLanguage,
      occasion: reservation.occasion,
      notes: reservation.notes,
    };
    if (reservation.status === "confirmed") {
      sendBookingConfirmedEmail(emailParams);
    } else {
      sendBookingPendingEmail(emailParams);
    }
  }

  // Without `guests.read` the answer names the guest and nothing more, like
  // the lists do; the stored row carries contact data and notes.
  return Response.json({ ...reservation, guest: withMailFlag(guestOnReservation(ctx, guest), guest) }, { status: 201 });
}
