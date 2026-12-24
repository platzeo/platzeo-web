import { type NextRequest } from "next/server";
import { fieldErrors, validationError } from "@/lib/api-errors";
import {
  RESTAURANT_PAGE_SIZE,
  isRestaurantFilter,
  loadPlatformRestaurants,
  pageOfRestaurants,
} from "@/lib/platform/restaurants";
import { slugHeldByRedirect } from "@/lib/slug-redirects";
import { db } from "@/lib/db";
import { restaurants, organisations, userRestaurants, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { authorize } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { OWNER_ROLE } from "@/lib/permissions/team";
import { restaurantCreateApiSchema } from "@/lib/validations";
import { ADDRESS_HELD_MESSAGE, addressHeldForUndo } from "@/lib/email-change";
import {
  isUniqueViolation,
  normalizeEmail,
  organisationInScope,
  sendInviteToUser,
} from "@/lib/account";
import { RestaurantLimitError, assertRestaurantLimit } from "@/lib/billing/gate";
import { createTrialOrganisation } from "@/lib/billing/organisation";
import { causeOf, logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";
import { NEW_RESTAURANT } from "@/lib/organisation/setup";
import { SLUG_MAX_LENGTH, SLUG_MIN_LENGTH, isReservedSlug } from "@/app/api/signup/reserved-slugs";
import { change, initial, recordEvent, touched } from "@/lib/events";
import { planLabel } from "@/lib/events/billing";
import { personName } from "@/lib/events/actor";

/**
 * GET /api/platform/restaurants
 * With org.restaurants.read the caller sees only the restaurants of their
 * own organisation.
 *
 * Without `page` the answer is the whole list (the selects of the other
 * platform pages use it). With `page` it is one page of it:
 * `?page=1&q=<search>&filter=all|open|closed|setup|locked|archived`, answered
 * as `{ rows, total, page, pageSize, pages, summary }`. `summary` counts
 * every restaurant in scope, whatever was searched. Each row says whether
 * guests can book there right now (`booking`), computed like the overview.
 */
export async function GET(request: NextRequest) {
  const ctx = await authorize(["platform.restaurants.read", "org.restaurants.read"]);
  if (ctx instanceof Response) return ctx;

  const { rows, periodLabel } = await loadPlatformRestaurants({ orgId: ctx.orgId });

  const params = request.nextUrl.searchParams;
  const pageParam = params.get("page");
  if (pageParam === null) return Response.json(rows);

  const page = Number(pageParam);
  const filter = params.get("filter") ?? "all";
  if (!Number.isInteger(page) || page < 1) {
    return validationError({ page: "Bitte geben Sie eine Seitenzahl ab 1 an." });
  }
  if (!isRestaurantFilter(filter)) {
    return validationError({ filter: "Diesen Filter gibt es nicht." });
  }
  const pageSize = Number(params.get("pageSize") ?? RESTAURANT_PAGE_SIZE);
  return Response.json(
    pageOfRestaurants(rows, periodLabel, {
      query: (params.get("q") ?? "").slice(0, 200),
      filter,
      page,
      pageSize: Number.isInteger(pageSize) ? pageSize : RESTAURANT_PAGE_SIZE,
    }),
    { headers: { "Cache-Control": "no-store" } },
  );
}

const ownerNameSchema = z.string().trim().max(100).optional();

/**
 * POST /api/platform/restaurants
 * Create a restaurant for a customer. When `ownerEmail` is given, the owner
 * gets an account with the owner role in the new restaurant and an
 * invitation mail (the wizard promises exactly that). An address that
 * already has an account is attached as owner instead; no mail is sent then.
 *
 * Without `orgId` the restaurant gets its own organisation on the 14-day
 * trial, like a self-signup (decision B1), provided there is an address to
 * bill.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("platform.restaurants.create");
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);

  const parsed = restaurantCreateApiSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Bitte prüfen Sie Ihre Eingaben.", errors: fieldErrors(parsed.error), code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const raw = body as Record<string, unknown>;
  const ownerFirstName = ownerNameSchema.safeParse(raw.ownerFirstName);
  const ownerLastName = ownerNameSchema.safeParse(raw.ownerLastName);
  if (!ownerFirstName.success || !ownerLastName.success) {
    return Response.json(
      { error: "Bitte prüfen Sie Ihre Eingaben.", errors: { ownerFirstName: "Der Name ist zu lang" }, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }
  // The rules of signup (3 to 63 characters, no reserved name).
  if (data.slug.length < SLUG_MIN_LENGTH || data.slug.length > SLUG_MAX_LENGTH || isReservedSlug(data.slug)) {
    return Response.json(
      {
        error: "Diese Web-Adresse kann nicht verwendet werden.",
        errors: { slug: "Diese Web-Adresse kann nicht verwendet werden." },
        code: "VALIDATION_FAILED",
      },
      { status: 400 }
    );
  }
  // Every restaurant starts in setup with the booking page off and goes live
  // through its first steps (lib/organisation/setup.ts), also one the
  // platform creates. A status in the request can only say the same.
  if (data.status !== undefined && data.status !== NEW_RESTAURANT.status) {
    const message =
      "Ein neues Restaurant beginnt in der Einrichtung. In Betrieb geht es, sobald Öffnungszeiten und ein Tisch angelegt sind und die Buchungsseite eingeschaltet wird.";
    return Response.json(
      { error: message, errors: { status: message }, code: "VALIDATION_FAILED" },
      { status: 400 }
    );
  }
  const ownerEmail = normalizeEmail(data.ownerEmail);

  // Check slug uniqueness
  const [existing] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, data.slug))
    .limit(1);

  // An old address of another restaurant that still redirects is taken too.
  if (existing || (await slugHeldByRedirect(data.slug))) {
    return Response.json(
      { error: "Diese Web-Adresse ist bereits vergeben.", code: "SLUG_TAKEN" },
      { status: 409 }
    );
  }

  if (data.orgId) {
    if (!isUuid(data.orgId) || !(await organisationInScope(ctx, data.orgId))) {
      return Response.json(
        { error: "Bitte prüfen Sie Ihre Eingaben.", errors: { orgId: "Diese Organisation gibt es nicht." }, code: "VALIDATION_FAILED" },
        { status: 400 }
      );
    }
  }

  // Every restaurant belongs to an organisation (decision B1). Without one
  // in the request a new one is created on the trial, and that needs an
  // address to bill.
  const billingEmail = ownerEmail || normalizeEmail(data.email);
  if (!data.orgId && !billingEmail) {
    return Response.json(
      {
        error:
          "Bitte wählen Sie eine Organisation oder geben Sie die E-Mail-Adresse der Inhaberin bzw. des Inhabers an.",
        errors: { ownerEmail: "E-Mail-Adresse ist erforderlich, wenn keine Organisation gewählt ist" },
        code: "VALIDATION_FAILED",
      },
      { status: 400 }
    );
  }

  // An address that is kept free for the account that moved away from it
  // gets no new account (FA-2); an address with an account is attached below.
  if (ownerEmail && (await addressHeldForUndo(ownerEmail))) {
    const [account] = await db.select({ id: users.id }).from(users).where(eq(users.email, ownerEmail)).limit(1);
    if (!account) {
      return Response.json(
        { error: ADDRESS_HELD_MESSAGE, errors: { ownerEmail: ADDRESS_HELD_MESSAGE }, code: "EMAIL_TAKEN" },
        { status: 409 },
      );
    }
  }

  // The real password is set through the invitation link.
  const placeholderHash = ownerEmail ? await bcrypt.hash(crypto.randomUUID(), 12) : "";

  type Owner = { userId: string; email: string; firstName: string; created: boolean };
  let result: { restaurant: typeof restaurants.$inferSelect; owner: Owner | null };
  try {
    result = await db.transaction(async (tx) => {
      let orgId: string;
      // The plan the new restaurant runs on, for the audit entry: the
      // organisation's (the restaurant row has none, W-101).
      let plan = data.plan || "starter";
      if (data.orgId) {
        // The plan's restaurant limit applies to platform admins too, unless
        // the organisation is billing-exempt. Locks the organisation row.
        orgId = data.orgId;
        await assertRestaurantLimit(tx, orgId);
        // The plan belongs to the organisation, whatever the request names.
        const [org] = await tx
          .select({ plan: organisations.plan })
          .from(organisations)
          .where(eq(organisations.id, orgId))
          .limit(1);
        if (org) plan = org.plan;
      } else {
        const org = await createTrialOrganisation(tx, {
          name: data.name,
          billingEmail,
          plan: data.plan,
          cause: causeOf(ctx),
        });
        orgId = org.id;
      }

      const [restaurant] = await tx
        .insert(restaurants)
        .values({
          name: data.name,
          slug: data.slug,
          orgId,
          description: data.description || "",
          address: data.address || "",
          city: data.city || "",
          country: data.country || "DE",
          phone: data.phone || "",
          email: data.email || "",
          ownerEmail,
          ...NEW_RESTAURANT,
          ...(data.slotIntervalMinutes !== undefined && { slotIntervalMinutes: data.slotIntervalMinutes }),
          ...(data.defaultTurnoverMinutes !== undefined && { defaultTurnoverMinutes: data.defaultTurnoverMinutes }),
          ...(data.maxPartySize !== undefined && { maxPartySize: data.maxPartySize }),
          ...(data.confirmationMode !== undefined && { confirmationMode: data.confirmationMode }),
        })
        .returning();
      await logStatusChange(tx, restaurantStatusChange(causeOf(ctx), restaurant, null, restaurant.status));

      let owner: Owner | null = null;
      if (ownerEmail) {
        const [account] = await tx
          .select({ id: users.id, email: users.email, firstName: users.firstName })
          .from(users)
          .where(eq(users.email, ownerEmail))
          .limit(1);
        if (account) {
          owner = { userId: account.id, email: account.email, firstName: account.firstName, created: false };
        } else {
          const [created] = await tx
            .insert(users)
            .values({
              firstName: ownerFirstName.data || "",
              lastName: ownerLastName.data || "",
              email: ownerEmail,
              passwordHash: placeholderHash,
              hasPassword: false,
              // The owner of a restaurant that comes with its own new
              // organisation owns that organisation, like after a signup
              // (decision B18). Added to an existing organisation, the
              // person owns the restaurant only.
              role: data.orgId ? OWNER_ROLE : "org_owner",
              orgId,
            })
            .returning({ id: users.id, email: users.email, firstName: users.firstName });
          owner = { userId: created.id, email: created.email, firstName: created.firstName, created: true };
        }
        await tx
          .insert(userRestaurants)
          .values({ userId: owner.userId, restaurantId: restaurant.id, role: OWNER_ROLE })
          .onConflictDoNothing();
      }
      await recordEvent(
        ctx,
        {
          action: "platform.restaurant.created",
          restaurantId: restaurant.id,
          organisationId: orgId,
          entity: { type: "restaurant", id: restaurant.id, label: restaurant.name },
          changes: [
            ...initial(restaurant, ["slug", "status"]),
            ...change("plan", null, planLabel(plan)),
            ...touched({}, restaurant, ["ownerEmail"]),
          ],
          meta: {
            newOrganisation: !data.orgId,
            owner: owner ? (owner.created ? "invited" : "attached") : "none",
          },
        },
        tx,
      );
      return { restaurant, owner };
    });
  } catch (err) {
    if (err instanceof RestaurantLimitError) {
      return Response.json({ error: err.message, code: err.code }, { status: 409 });
    }
    if (isUniqueViolation(err)) {
      return Response.json({ error: "Diese Web-Adresse ist bereits vergeben.", code: "SLUG_TAKEN" }, { status: 409 });
    }
    throw err;
  }

  let emailSent = false;
  if (result.owner?.created) {
    // The mail names the restaurant and who created it (PF-02): the owner
    // did not ask for an account and may never have heard of the person.
    emailSent = await sendInviteToUser(
      { id: result.owner.userId, email: result.owner.email, firstName: result.owner.firstName },
      { restaurantName: result.restaurant.name, inviterName: personName(ctx.user) },
    );
  }

  return Response.json(
    {
      ...result.restaurant,
      owner: result.owner
        ? { userId: result.owner.userId, created: result.owner.created, emailSent }
        : null,
    },
    { status: 201 }
  );
}
