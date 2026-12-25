import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceBookings, resourceCategories } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { belongsToRestaurant } from "@/lib/permissions/ownership";
import { resourceUpdateSchema } from "@/lib/validations";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { recordEvent, recordEvents, change, diff, touched, type Change } from "@/lib/events";
import { hoursChanges } from "@/lib/events/hours";
import { apiError, isUuid, readJson, validationError } from "@/lib/api-errors";
import { dateStrInTz } from "@/lib/dates";
import { activitySnapshot, keepWaitingActivityMails, queueActivityMail } from "@/lib/events/mail/guest-queue";
import { deletedOf } from "@/lib/guests/deleted-bookings";
import {
  bookingAuditLabel,
  comingBookingsOf,
  hasMailAddress,
} from "@/lib/resource-admin";
import { loadHours, parseHours, replaceHours, type HoursInput } from "../_lib/hours";
import { smallestPrice } from "@/lib/tickets/activity";
import { holdsMoney } from "@/lib/tickets/cancel";
import { refuseOnline } from "@/lib/tickets/settings";
import { dispatchActivityBooking } from "@/lib/webhooks";

const NOT_FOUND = { error: "Aktivität nicht gefunden" };

const UPDATABLE_FIELDS = [
  "categoryId",
  "name",
  "description",
  "imageUrl",
  "quantity",
  "maxPartySize",
  "minDurationMinutes",
  "maxDurationMinutes",
  "slotIntervalMinutes",
  "minAdvanceHours",
  "maxAdvanceDays",
  "bufferMinutes",
  "priceMode",
  "priceCents",
  "taxRate",
  "cancellationHours",
  "paymentMode",
  "payWithinHours",
  "confirmationMode",
  "isOnlineBookable",
  "isActive",
  "useRestaurantHours",
  "sortOrder",
  "posX",
  "posY",
  "rotation",
  "floorShape",
  "floorWidth",
  "floorHeight",
] as const;

// Placement on the floor plan. A body with only these needs floorplan.edit.
const FLOOR_PLAN_FIELDS: ReadonlySet<string> = new Set([
  "posX",
  "posY",
  "rotation",
  "floorShape",
  "floorWidth",
  "floorHeight",
]);

// Audit entry: these only as "changed" (a long text, an image path, the
// placement on the plan), every other field with its values.
const AUDIT_WITHOUT_VALUES: ReadonlySet<string> = new Set([
  "description",
  "imageUrl",
  ...FLOOR_PLAN_FIELDS,
]);

/** The category by name instead of by id. */
async function categoryChange(
  restaurantId: string,
  from: string | null,
  to: string | null,
): Promise<Change[]> {
  if (from === to) return [];
  try {
    const rows = await db
      .select({ id: resourceCategories.id, name: resourceCategories.name })
      .from(resourceCategories)
      .where(
        and(
          eq(resourceCategories.restaurantId, restaurantId),
          inArray(resourceCategories.id, [from, to].filter((v): v is string => !!v)),
        ),
      );
    const name = (v: string | null) =>
      v ? (rows.find((c) => c.id === v)?.name ?? "Kategorie") : null;
    return change("category", name(from), name(to));
  } catch {
    return touched({ category: from }, { category: to }, ["category"]);
  }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const [row] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  if (!row) return apiError("NOT_FOUND", NOT_FOUND);

  return Response.json({ ...row, openingHours: await loadHours(id) });
}

/**
 * Changes an activity. `hours` (optional) replaces its own opening hours in
 * the same step: both are saved, or neither.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize(["resources.manage", "floorplan.edit"]);
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { hours: hoursInput, ...fields } = body;
  const parsed = resourceUpdateSchema.safeParse(fields);
  if (!parsed.success) return validationError(parsed.error);
  // An upload of this restaurant or a picture the app ships, nobody else's.
  // What the row holds already may be sent back unchanged.
  if (!mayStorePicture(parsed.data.imageUrl, restaurantId)) {
    const [held] = await db
      .select({ imageUrl: resources.imageUrl })
      .from(resources)
      .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
      .limit(1);
    if (!held) return apiError("NOT_FOUND", NOT_FOUND);
    if (!mayStorePicture(parsed.data.imageUrl, restaurantId, held.imageUrl)) {
      return validationError({ imageUrl: FOREIGN_IMAGE_MESSAGE });
    }
  }

  // Only the keys the caller really sent are applied. The schema fills in
  // nothing for a missing key; this guard stays as the second line.
  const sent = new Set(Object.keys(fields));
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  const changed: string[] = [];
  for (const k of UPDATABLE_FIELDS) {
    if (!sent.has(k)) continue;
    const v = (parsed.data as Record<string, unknown>)[k];
    if (v !== undefined) {
      updates[k] = v;
      changed.push(k);
    }
  }

  const floorPlanOnly =
    hoursInput === undefined && changed.length > 0 && changed.every((k) => FLOOR_PLAN_FIELDS.has(k));
  const denied = await ctx.require(floorPlanOnly ? "floorplan.edit" : "resources.manage");
  if (denied) return denied;

  let hours: HoursInput[] | null = null;
  if (hoursInput !== undefined) {
    const result = parseHours(hoursInput);
    if (result instanceof Response) return result;
    hours = result;
  }

  // The category is stored as a reference, so it must be one of this restaurant.
  if (
    sent.has("categoryId") &&
    !(await belongsToRestaurant(resourceCategories, parsed.data.categoryId, restaurantId))
  ) {
    return validationError({ categoryId: "Diese Kategorie gibt es nicht mehr." });
  }

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  if (!before) return apiError("NOT_FOUND", NOT_FOUND);

  // The longest duration against the shortest, also when only one of them is sent.
  const minDuration = (updates.minDurationMinutes as number | undefined) ?? before.minDurationMinutes;
  const maxDuration = (updates.maxDurationMinutes as number | undefined) ?? before.maxDurationMinutes;
  if ((sent.has("minDurationMinutes") || sent.has("maxDurationMinutes")) && maxDuration < minDuration) {
    return validationError({
      [sent.has("maxDurationMinutes") ? "maxDurationMinutes" : "minDurationMinutes"]:
        "Die längste Dauer darf nicht kürzer sein als die kürzeste",
    });
  }

  const next = { ...before, ...(updates as Partial<typeof before>) };
  if (sent.has("paymentMode") || next.paymentMode === "online") {
    const refused = await refuseOnline(restaurantId, { paymentMode: next.paymentMode, cents: smallestPrice(next), priceField: "priceCents" }, before);
    if (refused) return refused;
  }

  const hoursBefore = hours ? await loadHours(id) : [];
  let updated: typeof resources.$inferSelect | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(resources)
        .set(updates)
        .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
        .returning();
      if (row && hours) await replaceHours(tx, id, hours);
      return row;
    });
  } catch (err) {
    console.error("updating a resource failed", err);
    return apiError("INTERNAL_ERROR");
  }

  if (!updated) return apiError("NOT_FOUND", NOT_FOUND);

  // A body with only the placement (dragging on the plan) ends up as
  // "changed" entries without values, like a moved table.
  if (changed.length > 0 || !hours) {
    await recordEvent(ctx, {
      action: "resource.updated",
      entity: { type: "resource", id: updated.id, label: updated.name },
      changes: [
        ...diff(
          before,
          updated,
          changed.filter((f) => !AUDIT_WITHOUT_VALUES.has(f) && f !== "categoryId"),
        ),
        ...(changed.includes("categoryId")
          ? await categoryChange(restaurantId, before.categoryId ?? null, updated.categoryId)
          : []),
        ...touched(before, updated, changed.filter((f) => AUDIT_WITHOUT_VALUES.has(f))),
      ],
    });
  }
  if (hours) {
    const hourChanges = hoursChanges(hoursBefore, hours);
    if (hourChanges.length > 0) {
      await recordEvent(ctx, {
        action: "resource.hours.updated",
        entity: { type: "resource", id: updated.id, label: updated.name },
        changes: hourChanges,
      });
    }
  }

  return Response.json(updated);
}

/**
 * Deletes an activity with everything that hangs on it (hours, blocks, all
 * bookings).
 *
 * While bookings are still to come (open or confirmed, not over yet) the
 * answer is 409 RESOURCE_HAS_BOOKINGS with their number. `?force=1` then
 * cancels them first: every such guest with an e-mail address is told by
 * mail, and after that the activity is deleted. Switching the activity to
 * inactive is the gentler way and keeps the bookings.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", NOT_FOUND);
  const force = ["1", "true"].includes(request.nextUrl.searchParams.get("force") ?? "");

  // All of it or nothing: a guest whose booking is gone always has a mail
  // that says so. The activity is locked first, so no booking comes in
  // between the count and the delete.
  const result = await db.transaction(async (tx) => {
    const mine = and(eq(resources.id, id), eq(resources.restaurantId, restaurantId));
    const [resource] = await tx.select({ id: resources.id, name: resources.name }).from(resources).where(mine).for("update");
    if (!resource) return null;
    const coming = await comingBookingsOf(restaurantId, id, tx);
    if (coming.length > 0 && !force) return { deleted: false as const, coming };
    // Paid bookings are cancelled one by one, so that the money is settled with each.
    for (const c of coming) if (await holdsMoney(tx, "activity", c.booking.id)) return { paid: true as const };

    // Cancelled first, so the bookings that the delete takes along were
    // cancelled on the record. The mails bring what they say, because the
    // bookings are gone when they are sent; so does one that still waits
    // about a booking that was cancelled before.
    await keepWaitingActivityMails(tx, eq(resourceBookings.resourceId, id));
    await recordEvents(
      ctx,
      coming.map((c) => ({
        action: "resource.booking.cancelled" as const,
        entity: {
          type: "resource_booking",
          id: c.booking.id,
          label: bookingAuditLabel(c.guest, resource.name, c.booking.startsAt),
        },
        changes: change("status", c.booking.status, "cancelled"),
        realtime: { date: dateStrInTz(c.booking.startsAt) },
      })),
      tx,
    );
    for (const c of coming) {
      if (!hasMailAddress(c.guest)) continue;
      await queueActivityMail(tx, "activity.removed", c.booking, {
        declined: c.booking.status === "pending",
        snapshot: activitySnapshot(c.guest, resource.name, c.booking),
      });
    }
    // All of them, past ones too: their entries in the log name guests.
    const bookings = await tx
      .select({ id: resourceBookings.id, guestId: resourceBookings.guestId })
      .from(resourceBookings)
      .where(eq(resourceBookings.resourceId, id));
    await tx.delete(resources).where(mine);
    await recordEvent(
      ctx,
      {
        action: "resource.deleted",
        entity: { type: "resource", id: resource.id, label: resource.name },
        meta: deletedOf(bookings),
      },
      tx,
    );
    return { deleted: true as const, coming, resource };
  });
  if (!result) return apiError("NOT_FOUND", NOT_FOUND);

  if ("paid" in result) return apiError("BOOKING_HAS_PAYMENT", { error: "Für diese Aktivität haben Gäste schon bezahlt. Bitte stornieren Sie zuerst diese Buchungen." });
  const { coming } = result;
  const guestsWithEmail = coming.filter((c) => hasMailAddress(c.guest)).length;
  if (!result.deleted) {
    return apiError("RESOURCE_HAS_BOOKINGS", {
      error:
        coming.length === 1
          ? "Für diese Aktivität gibt es noch eine kommende Buchung."
          : `Für diese Aktivität gibt es noch ${coming.length} kommende Buchungen.`,
      count: coming.length,
      guestsWithEmail,
    });
  }
  for (const { booking, guest } of coming) {
    dispatchActivityBooking(restaurantId, { resource: result.resource, guest }, booking, { ...booking, status: "cancelled" });
  }
  return Response.json({ success: true, cancelledBookings: coming.length, guestsNotified: guestsWithEmail });
}
