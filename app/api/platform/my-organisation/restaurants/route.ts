import { type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants, userRestaurants } from "@/lib/db/schema";
import { isUniqueViolation } from "@/lib/account";
import { RestaurantLimitError, assertRestaurantLimit } from "@/lib/billing/gate";
import { causeOf, logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";
import { BILLING_PAGE_PATH } from "@/lib/billing/urls";
import { initial, recordEvent } from "@/lib/events";
// The German sentences for what the validator says by itself ("Invalid
// input: expected string, received undefined"); messages the schema names
// are kept.
import { fieldErrors } from "@/lib/api-errors";
import { addRestaurantSchema } from "@/lib/organisation/restaurant-input";
import { NEW_RESTAURANT } from "@/lib/organisation/setup";
import { authorize, forbidden, notFound } from "@/lib/permissions/authorize";
import { writeSelection } from "@/lib/permissions/selection";
import { OWNER_ROLE } from "@/lib/permissions/team";
import { slugHeldByRedirect } from "@/lib/slug-redirects";

const SLUG_TAKEN = "Diese Web-Adresse ist bereits vergeben.";

function slugTaken(): Response {
  return Response.json(
    { error: SLUG_TAKEN, code: "SLUG_TAKEN", errors: { slug: SLUG_TAKEN } },
    { status: 409 },
  );
}

/**
 * POST /api/platform/my-organisation/restaurants
 * An organisation owner adds a restaurant to the own organisation (decision
 * B19). There is no organisation id in the request on purpose: it is always
 * the caller's.
 *
 * The plan's restaurant limit is checked in the same transaction as the
 * insert. The new restaurant starts in setup with the booking page off; the
 * owner switches it on once opening hours and tables exist
 * (POST /api/admin/setup). The caller becomes its owner by membership, like
 * at signup, and it becomes their active restaurant.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("org.restaurants.create");
  if (ctx instanceof Response) return ctx;
  // An organisation permission always comes with the caller's organisation.
  const orgId = ctx.orgId;
  if (!orgId) return forbidden("org.restaurants.create");

  const body: unknown = await request.json().catch(() => null);
  const parsed = addRestaurantSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      {
        error: Object.values(errors)[0] ?? "Bitte überprüfen Sie Ihre Eingaben.",
        code: "INVALID",
        errors,
      },
      { status: 400 },
    );
  }
  const data = parsed.data;

  const [existing] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, data.slug))
    .limit(1);
  // An old address of another restaurant that still redirects is taken too.
  if (existing || (await slugHeldByRedirect(data.slug))) return slugTaken();

  let created: { id: string; slug: string; name: string };
  try {
    created = await db.transaction(async (tx) => {
      // Locks the organisation row, so two requests cannot both take the
      // last place of the plan. Exempt organisations have no limit.
      await assertRestaurantLimit(tx, orgId);

      const [org] = await tx
        .select({ plan: organisations.plan })
        .from(organisations)
        .where(eq(organisations.id, orgId))
        .limit(1);
      if (!org) throw new OrganisationGone();

      const [restaurant] = await tx
        .insert(restaurants)
        .values({
          orgId,
          name: data.name,
          slug: data.slug,
          address: data.address ?? "",
          city: data.city ?? "",
          country: "DE",
          phone: data.phone ?? "",
          ownerEmail: ctx.user.email,
          // Not bookable until hours and tables exist and the owner says so.
          ...NEW_RESTAURANT,
        })
        .returning();
      await logStatusChange(tx, restaurantStatusChange(causeOf(ctx), restaurant, null, restaurant.status));

      await tx
        .insert(userRestaurants)
        .values({ userId: ctx.user.id, restaurantId: restaurant.id, role: OWNER_ROLE })
        .onConflictDoNothing();

      await recordEvent(
        ctx,
        {
          action: "organisation.restaurant.created",
          restaurantId: restaurant.id,
          organisationId: orgId,
          entity: { type: "restaurant", id: restaurant.id, label: restaurant.name },
          changes: initial(restaurant, ["slug", "status"]),
        },
        tx,
      );
      return { id: restaurant.id, slug: restaurant.slug, name: restaurant.name };
    });
  } catch (err) {
    if (err instanceof RestaurantLimitError) {
      return Response.json(
        {
          error: err.message,
          code: err.code,
          limit: err.limit,
          plan: err.planName,
          billingUrl: BILLING_PAGE_PATH,
        },
        { status: 409 },
      );
    }
    if (err instanceof OrganisationGone) return notFound("Organisation nicht gefunden");
    // Two requests raced for the same address.
    if (isUniqueViolation(err)) return slugTaken();
    throw err;
  }

  // Take the owner into the new restaurant: the next admin page is its.
  await writeSelection(ctx.user.id, created.id);

  return Response.json(created, { status: 201 });
}

class OrganisationGone extends Error {}
