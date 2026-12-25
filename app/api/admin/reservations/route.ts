import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { reservations, guests, tables as tablesSchema } from "@/lib/db/schema";
import { eq, and, or, sql, inArray, gte, lt, lte, desc } from "drizzle-orm";
import { authorize, notFound, type RestaurantContext } from "@/lib/permissions/authorize";
import { withPayments } from "@/lib/payments/summary";
import { apiError, fieldErrors, readJson, validationError } from "@/lib/api-errors";
import { canSeeReservationDate, reservationWindow } from "@/lib/permissions/day-plan";
import { adminReservationApiSchema } from "@/lib/validations";
import { recordEvent } from "@/lib/events";
import { BookingConflictError } from "@/lib/availability";
import {
  GuestGoneError,
  createReservationIn,
  guestEntry,
  type GuestEntry,
  type ReservationCreated,
} from "@/lib/reservation-create";
import { dispatchCreated } from "@/lib/reservation-webhooks";
import { reservationAnswer, reservationAnswers } from "@/lib/reservation-answer";
import { cancelledRequestKinds } from "@/lib/reservation-declined";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { matchesSearch, parseSearch } from "@/lib/search";
import { isDateStr, todayStr } from "@/lib/dates";
import { openChangeRequests } from "@/lib/guest-change";
import { openRequestsWhere } from "@/lib/open-requests";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most rows a search over all days returns. */
const SEARCH_LIMIT = 60;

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
  const answer = await reservationAnswers(ctx, found.map((r) => r.guest));
  return Response.json(
    await withPayments(
      found.map((r) => ({
        ...answer(r.reservation, r.guest),
        declined: requestKinds.get(r.reservation.id) === "declined",
        withdrawn: requestKinds.get(r.reservation.id) === "withdrawn",
        table: r.table,
      })),
    ),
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
 * `?requests=all` adds reservations whose guest asks for a change.
 */
async function openRequests(ctx: RestaurantContext, withChanges: boolean) {
  const rows = await db
    .select({ reservation: reservations, guest: guests, table: tablesSchema })
    .from(reservations)
    .leftJoin(guests, eq(reservations.guestId, guests.id))
    .leftJoin(tablesSchema, eq(reservations.tableId, tablesSchema.id))
    .where(openRequestsWhere(ctx, { withChanges }))
    .orderBy(reservations.date, reservations.time, reservations.createdAt, reservations.id)
    .limit(OPEN_REQUESTS_LIMIT);
  const wishes = await openChangeRequests(rows.map((r) => r.reservation.id));
  const answer = await reservationAnswers(ctx, rows.map((r) => r.guest));
  return Response.json(
    await withPayments(
      rows.map((r) => ({
        ...answer(r.reservation, r.guest),
        changeRequest: wishes.get(r.reservation.id) ?? null,
        declined: false,
        withdrawn: false,
        table: r.table,
      })),
    ),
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
    if (requests !== "open" && requests !== "all") {
      return apiError("INVALID_PARAMETER", {
        error: "Für requests sind nur die Werte „open“ und „all“ möglich.",
        parameter: "requests",
      });
    }
    return openRequests(ctx, requests === "all");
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
  const wishes = await openChangeRequests(rows.map((r) => r.reservation.id));
  const answer = await reservationAnswers(ctx, rows.map((r) => r.guest));
  const result = rows.map((r) => ({
    ...answer(r.reservation, r.guest),
    /** What the guest would like instead, while the restaurant has not answered. */
    changeRequest: wishes.get(r.reservation.id) ?? null,
    // "Abgelehnt" instead of "Storniert" in the admin (lib/reservation-declined.ts).
    declined: requestKinds.get(r.reservation.id) === "declined",
    // A request the guest cancelled or that ran out: it goes back to an
    // open request, not to a confirmed reservation.
    withdrawn: requestKinds.get(r.reservation.id) === "withdrawn",
    table: r.table,
  }));

  return Response.json(await withPayments(result));
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("reservations.create");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = adminReservationApiSchema.safeParse(body);
  if (!parsed.success) {
    return validationError(fieldErrors(parsed.error));
  }

  const data = parsed.data;
  // A guest picked from the search; whoever may not see guests cannot name one.
  if (data.guestId) {
    const denied = await ctx.require("guests.read");
    if (denied) return denied;
  } else if (!data.guestFirstName) {
    return validationError({ guestFirstName: "Bitte geben Sie den Vornamen ein." });
  }
  const source = data.source || "phone";
  const guest: GuestEntry | null = data.guestId
    ? { kind: "known", id: data.guestId }
    : guestEntry({
        firstName: data.guestFirstName!,
        lastName: data.guestLastName ?? "",
        email: (data.guestEmail ?? "").trim(),
        phone: (data.guestPhone ?? "").trim(),
        walkIn: source === "walkin",
        update: data.updateGuest,
      });
  if (!guest) {
    const message = "Bitte geben Sie eine E-Mail-Adresse oder eine Telefonnummer an";
    return validationError({ guestEmail: message, guestPhone: message }, { error: message });
  }

  if ([data.tableId, ...(data.combinedTableIds ?? [])].some((id) => id && !UUID_RE.test(id))) {
    return apiError("INVALID_TABLE");
  }

  let created: ReservationCreated;
  try {
    created = await db.transaction((tx) =>
      createReservationIn(tx, ctx, {
        restaurantId,
        date: data.date,
        time: data.time,
        partySize: data.partySize,
        durationMinutes: data.durationMinutes,
        bufferMinutes: data.bufferMinutes,
        guest,
        phone: data.guestPhone?.trim() || null,
        table: {
          tableId: data.tableId || null,
          combinedTableIds: data.combinedTableIds ?? [],
          requiredTagIds: data.requiredTagIds,
          areaId: data.areaId,
        },
        status: data.status || "confirmed",
        source,
        occasion: data.occasion || null,
        notes: data.notes || null,
        notifyGuest: data.notifyGuest !== false,
      }),
    );
  } catch (err) {
    if (err instanceof GuestGoneError) return notFound("Diesen Gast gibt es nicht mehr");
    if (err instanceof BookingConflictError) {
      return apiError(err.status === 400 ? "INVALID_TABLE" : "TABLE_NOT_AVAILABLE", {
        ...(err.status === 400 ? {} : { error: err.message }),
        status: err.status,
      });
    }
    throw err;
  }

  // Without `guests.read` the answer names the guest and nothing more, like
  // the lists do; the stored rows carry contact data and notes.
  const answer = await reservationAnswer(ctx, created.reservation, created.guest);
  if (created.duplicate) return Response.json({ ...answer, duplicate: true }, { status: 200 });

  if (created.tablesChanged) {
    // The tables changed with it: the floor plan of every open client follows.
    await recordEvent(ctx, { action: "table.status", audit: false });
  }
  dispatchCreated(created);
  return Response.json(answer, { status: 201 });
}
