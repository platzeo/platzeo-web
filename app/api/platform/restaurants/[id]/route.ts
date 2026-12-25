import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  organisations,
  platformPlanEnum,
  restaurantStatusEnum,
  vouchers,
} from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors, isUniqueViolation, isUuid, readJson, type ApiErrorCode, validationError } from "@/lib/api-errors";
import { customDomainOf } from "@/lib/custom-domain";
import { SLUG_MAX_LENGTH, SLUG_MIN_LENGTH, isReservedSlug } from "@/app/api/signup/reserved-slugs";
import { recordSlugChange, slugHeldByRedirect } from "@/lib/slug-redirects";
import { RestaurantLimitError, assertRestaurantLimit } from "@/lib/billing/gate";
import { z } from "zod";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { organisationName } from "@/lib/events/billing";
import { bookingPageOn, loadSetupState } from "@/lib/organisation/setup";
import { loadLockInfo } from "@/lib/platform/lock";
import { loadPlatformRestaurants } from "@/lib/platform/restaurants";
import { formatCents } from "@/lib/payments/guarantee";
import { heldOn } from "@/lib/vouchers/ledger";

class VouchersHoldMoney extends Error {
  constructor(cents: number) {
    super(`Auf Gutscheinen dieses Restaurants sind noch ${formatCents(cents, "de")}. Sie gelten nur in der bisherigen Organisation. Bitte erst einlösen, auszahlen oder erstatten.`);
  }
}

// A slug becomes a host name (<slug>.platzeo.de): one DNS label.
const slugSchema = z
  .string()
  .min(SLUG_MIN_LENGTH, `Die Web-Adresse braucht mindestens ${SLUG_MIN_LENGTH} Zeichen.`)
  .max(SLUG_MAX_LENGTH, `Die Web-Adresse darf höchstens ${SLUG_MAX_LENGTH} Zeichen lang sein.`)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Die Web-Adresse darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.",
  );

const optionalText = (max: number, label: string) =>
  z
    .string(`${label}: Bitte geben Sie einen Text an.`)
    .max(max, `${label}: höchstens ${max} Zeichen.`)
    .nullable()
    .optional();

// zod reports the issue of the matching union branch when there is one, so
// the German text has to sit on the branch as well as on the union.
const optionalEmail = (label: string) => {
  const message = `${label}: Bitte geben Sie eine gültige E-Mail-Adresse an.`;
  return z
    .union([z.literal(""), z.string().max(255, message).email(message)], message)
    .nullable()
    .optional();
};

const restaurantUpdateSchema = z.object({
  name: z
    .string("Bitte geben Sie einen Namen an.")
    .trim()
    .min(1, "Bitte geben Sie einen Namen an.")
    .max(255, "Der Name darf höchstens 255 Zeichen lang sein.")
    .optional(),
  // Format and length are checked below, and only when the slug changes, so
  // an older slug does not block saving the other fields.
  slug: z
    .string("Bitte geben Sie eine Web-Adresse an.")
    .trim()
    .max(255, "Die Web-Adresse darf höchstens 63 Zeichen lang sein.")
    .optional(),
  orgId: z
    .string("Bitte wählen Sie eine gültige Organisation.")
    .uuid("Bitte wählen Sie eine gültige Organisation.")
    .nullable()
    .optional(),
  description: optionalText(5000, "Beschreibung"),
  address: optionalText(500, "Adresse"),
  city: optionalText(255, "Stadt"),
  country: z
    .string("Land: Bitte geben Sie den zweistelligen Ländercode an, zum Beispiel DE.")
    .regex(/^[A-Za-z]{2}$/, "Land: Bitte geben Sie den zweistelligen Ländercode an, zum Beispiel DE.")
    .nullable()
    .optional(),
  phone: optionalText(50, "Telefon"),
  email: optionalEmail("E-Mail"),
  ownerEmail: optionalEmail("E-Mail des Inhabers"),
  plan: z.enum(platformPlanEnum.enumValues, "Bitte wählen Sie einen gültigen Tarif.").optional(),
  status: z
    .enum(restaurantStatusEnum.enumValues, "Bitte wählen Sie einen gültigen Status.")
    .optional(),
  primaryColor: z
    .string("Die Farbe muss ein Hex-Wert wie #14422b sein.")
    .regex(/^#[0-9a-fA-F]{6}$/, "Die Farbe muss ein Hex-Wert wie #14422b sein.")
    .nullable()
    .optional(),
  logoUrl: optionalText(2000, "Logo"),
  heroImageUrl: optionalText(2000, "Titelbild"),
  trialEndsAt: z
    .union(
      [
        z.string().datetime({ offset: true }),
        z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .refine((v) => !Number.isNaN(new Date(v).getTime())),
      ],
      "Bitte geben Sie das Ende der Testphase als Datum an.",
    )
    .nullable()
    .optional(),
});

function badRequest(error: string, errors?: Record<string, string>): Response {
  return validationError(errors ?? {}, { error });
}

function conflict(code: ApiErrorCode, error: string, field: string): Response {
  return apiError(code, { error, errors: { [field]: error } });
}

const NOT_FOUND = "Restaurant nicht gefunden";
const SLUG_TAKEN = "Diese Web-Adresse ist bereits vergeben";
// With org.restaurants.read the caller reaches only restaurants of their own
// organisation; any other restaurant is answered like a missing one.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize(["platform.restaurants.read", "org.restaurants.read"]);
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: NOT_FOUND });

  const [row] = await db
    .select({
      restaurant: restaurants,
      orgName: organisations.name,
      orgPlan: organisations.plan,
    })
    .from(restaurants)
    .leftJoin(organisations, eq(restaurants.orgId, organisations.id))
    .where(
      and(
        eq(restaurants.id, id),
        ctx.orgId !== null ? eq(restaurants.orgId, ctx.orgId) : undefined,
      ),
    )
    .limit(1);

  if (!row) return apiError("NOT_FOUND", { error: NOT_FOUND });

  // The plan and the trial that apply are the organisation's; the
  // restaurant row has no copy of either since migration 0071 (W-101).
  const restaurant = row.restaurant;

  // The numbers and the booking state as the list and the overview have them.
  const [{ rows }, setup, lock, customDomain] = await Promise.all([
    loadPlatformRestaurants({ ids: [id] }),
    loadSetupState(id),
    row.restaurant.status === "suspended" ? loadLockInfo(id) : null,
    customDomainOf(id),
  ]);
  const facts = rows[0];

  return Response.json({
    ...restaurant,
    /** Its own name and how far it is; entered in the restaurant's booking page settings. */
    customDomain,
    // The booking-page switch as guests experience it (never on in setup).
    bookingPageActive: bookingPageOn(row.restaurant),
    orgName: row.orgName,
    orgPlan: row.orgPlan,
    tableCount: facts?.tableCount ?? 0,
    reservationCount: facts?.reservationCount ?? 0,
    countedThisMonth: facts?.countedThisMonth ?? 0,
    booking: facts?.booking ?? { open: false, reasons: [], pausedReason: null },
    setup: setup ? { hasHours: setup.hasHours, hasTables: setup.hasTables } : null,
    lock: lock
      ? { reason: lock.reason, lockedAt: lock.lockedAt.toISOString(), statusBefore: lock.statusBefore }
      : null,
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.restaurants.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: NOT_FOUND });

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = restaurantUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return badRequest(Object.values(errors)[0] ?? "Ungültige Eingabe", errors);
  }
  const data = parsed.data;

  const [current] = await db
    .select({
      id: restaurants.id,
      slug: restaurants.slug,
      orgId: restaurants.orgId,
      status: restaurants.status,
    })
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);

  if (!current) return apiError("NOT_FOUND", { error: NOT_FOUND });

  // The status is not a field of this form. Into the archive and out of it
  // lead the archive and restore routes (they free and take the place in the
  // plan), a lock is set and lifted with its reason through the status
  // route, and a restaurant goes live through its first steps
  // (lib/organisation/setup.ts), never by a status written here.
  if (data.status !== undefined && data.status !== current.status) {
    if (current.status === "archived") {
      return apiError("RESTAURANT_IS_ARCHIVED", { errors: { status: "Bitte stellen Sie das Restaurant zuerst wieder her." } });
    }
    if (data.status === "archived") {
      const message = "Bitte archivieren Sie das Restaurant über „Archivieren“, nicht über den Status.";
      return badRequest(message, { status: message });
    }
    const message =
      "Der Status wird hier nicht gesetzt. Ein Restaurant sperren oder freigeben Sie über „Sperren“ und „Reaktivieren“; in Betrieb geht es über die ersten Schritte im Restaurant.";
    return badRequest(message, { status: message });
  }
  // The trial belongs to the organisation and is set on its billing page.
  if (data.trialEndsAt !== undefined) {
    const message = "Die Testphase gehört zur Organisation und wird in deren Abrechnung festgelegt.";
    return badRequest(message, { trialEndsAt: message });
  }

  // The plan that counts is the organisation's (limits, quota, price); the
  // restaurant has none of its own (W-101). A plan in the body is refused
  // when it differs from the organisation's, so nobody "upgrades" one
  // restaurant here and wonders why nothing changes; the same plan changes
  // nothing.
  if (data.plan !== undefined) {
    const orgId = data.orgId !== undefined ? data.orgId : current.orgId;
    if (orgId) {
      const [org] = await db
        .select({ plan: organisations.plan })
        .from(organisations)
        .where(eq(organisations.id, orgId))
        .limit(1);
      if (org && org.plan !== data.plan) {
        return apiError("PLAN_BELONGS_TO_ORGANISATION", {
          errors: { plan: "Der Tarif wird an der Organisation geändert." },
        });
      }
    }
  }

  const updates: Partial<typeof restaurants.$inferInsert> = { updatedAt: new Date() };

  if (data.name !== undefined) updates.name = data.name;
  if (data.description !== undefined) updates.description = data.description;
  if (data.address !== undefined) updates.address = data.address;
  if (data.city !== undefined) updates.city = data.city;
  if (data.country !== undefined) updates.country = data.country?.toUpperCase() ?? null;
  if (data.phone !== undefined) updates.phone = data.phone;
  if (data.email !== undefined) updates.email = data.email;
  if (data.ownerEmail !== undefined) updates.ownerEmail = data.ownerEmail;
  if (data.primaryColor !== undefined) updates.primaryColor = data.primaryColor;
  if (data.logoUrl !== undefined) updates.logoUrl = data.logoUrl;
  if (data.heroImageUrl !== undefined) updates.heroImageUrl = data.heroImageUrl;

  if (data.slug !== undefined && data.slug !== current.slug) {
    const slug = slugSchema.safeParse(data.slug);
    if (!slug.success) {
      const message = slug.error.issues[0]?.message ?? "Ungültige Web-Adresse";
      return badRequest(message, { slug: message });
    }
    if (isReservedSlug(slug.data)) {
      const message = "Diese Web-Adresse ist reserviert. Bitte wählen Sie eine andere.";
      return badRequest(message, { slug: message });
    }
    const [taken] = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(and(eq(restaurants.slug, slug.data), ne(restaurants.id, current.id)))
      .limit(1);
    // An old address of another restaurant that still redirects is taken too.
    if (taken || (await slugHeldByRedirect(slug.data, current.id))) {
      return conflict("SLUG_TAKEN", SLUG_TAKEN, "slug");
    }
    updates.slug = slug.data;
  }

  // Moving a restaurant into another organisation adds a restaurant there:
  // that organisation's plan limit applies (checked in the transaction).
  const joinsOrgId =
    data.orgId !== undefined && data.orgId !== null && data.orgId !== current.orgId
      ? data.orgId
      : null;
  if (data.orgId !== undefined) {
    // Every restaurant belongs to an organisation (decision B1); one that
    // has an organisation cannot be taken out of it, only moved.
    if (data.orgId === null && current.orgId !== null) {
      const message = "Ein Restaurant braucht eine Organisation. Bitte wählen Sie eine andere, statt sie zu entfernen.";
      return badRequest(message, { orgId: message });
    }
    if (data.orgId !== null && data.orgId !== current.orgId) {
      const [org] = await db
        .select({ id: organisations.id })
        .from(organisations)
        .where(eq(organisations.id, data.orgId))
        .limit(1);
      if (!org) {
        const message = "Diese Organisation gibt es nicht.";
        return badRequest(message, { orgId: message });
      }
    }
    updates.orgId = data.orgId;
  }

  let updated: typeof restaurants.$inferSelect | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      if (joinsOrgId) {
        await assertRestaurantLimit(tx, joinsOrgId);
        // They belong to the organisation that sold them: nobody could redeem them here any more.
        const held = await heldOn(tx, eq(vouchers.restaurantId, current.id));
        if (held.cents > 0) throw new VouchersHoldMoney(held.cents);
      }
      const [before] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, current.id))
        .limit(1);
      const [row] = await tx
        .update(restaurants)
        .set(updates)
        .where(eq(restaurants.id, current.id))
        .returning();
      // The old address keeps redirecting, as after a change in the admin.
      if (row && before && before.slug !== row.slug) {
        await recordSlugChange(tx, row.id, before.slug, row.slug);
      }
      if (row && before) {
        const moved = before.orgId !== row.orgId;
        await recordEvent(
          ctx,
          {
            action: "platform.restaurant.updated",
            restaurantId: row.id,
            organisationId: row.orgId,
            entity: { type: "restaurant", id: row.id, label: row.name },
            changes: [
              ...diff(before, row, ["name", "slug", "city", "country", "primaryColor"]),
              // The organisation by name, not by id.
              ...(moved
                ? change(
                    "organisation",
                    await organisationName(before.orgId, tx),
                    await organisationName(row.orgId, tx),
                  )
                : []),
              // Contact data, long texts and image addresses: that they changed, not their content.
              ...touched(before, row, [
                "description",
                "address",
                "phone",
                "email",
                "ownerEmail",
                "logoUrl",
                "heroImageUrl",
              ]),
            ],
            // Another organisation changes who may open the restaurant.
            ...(moved ? { reauthorize: { everyone: true } } : {}),
          },
          tx,
        );
      }
      return row;
    });
  } catch (err) {
    if (err instanceof VouchersHoldMoney) return conflict("VOUCHERS_HOLD_MONEY", err.message, "orgId");
    if (err instanceof RestaurantLimitError) {
      return Response.json(
        { error: err.message, code: err.code, errors: { orgId: err.message } },
        { status: 409 },
      );
    }
    // Two requests raced for the same slug.
    if (isUniqueViolation(err)) return conflict("SLUG_TAKEN", SLUG_TAKEN, "slug");
    throw err;
  }

  if (!updated) return apiError("NOT_FOUND", { error: NOT_FOUND });

  return Response.json(updated);
}
