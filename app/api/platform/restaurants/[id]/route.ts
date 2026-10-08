import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  restaurants,
  organisations,
  platformPlanEnum,
  restaurantStatusEnum,
} from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { apiError, fieldErrors, isUuid, readJson, type ApiErrorCode, validationError } from "@/lib/api-errors";
import { isPlatzeoHost } from "@/lib/platform/own-hosts";
import { SLUG_MAX_LENGTH, SLUG_MIN_LENGTH, isReservedSlug } from "@/app/api/signup/reserved-slugs";
import { recordSlugChange, slugHeldByRedirect } from "@/lib/slug-redirects";
import { RestaurantLimitError, assertRestaurantLimit } from "@/lib/billing/gate";
import { z } from "zod";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { organisationName, planLabel } from "@/lib/events/billing";
import { formatBerlinDate } from "@/lib/billing/time";

// A slug becomes a host name (<slug>.platzeo.de): one DNS label.
const slugSchema = z
  .string()
  .min(SLUG_MIN_LENGTH, `Die Web-Adresse braucht mindestens ${SLUG_MIN_LENGTH} Zeichen.`)
  .max(SLUG_MAX_LENGTH, `Die Web-Adresse darf höchstens ${SLUG_MAX_LENGTH} Zeichen lang sein.`)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Die Web-Adresse darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.",
  );

const HOST_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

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

const DOMAIN_INVALID =
  "Bitte geben Sie die Domain ohne https:// und ohne Pfad an, zum Beispiel reservierung.beispiel.de.";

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
  // "" clears the domain, like null.
  customDomain: z
    .union(
      [z.literal(""), z.string().trim().toLowerCase().regex(HOST_NAME, DOMAIN_INVALID)],
      DOMAIN_INVALID,
    )
    .nullable()
    .optional(),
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
const DOMAIN_TAKEN = "Diese Domain wird bereits von einem anderen Restaurant verwendet.";
const DOMAIN_RESERVED =
  "Diese Domain gehört zu Platzeo und kann nicht als eigene Domain eingetragen werden. Die Adresse unter platzeo.de ergibt sich aus der Web-Adresse des Restaurants.";

/** Name of the unique index a failed write ran into, or null for other errors. */
function violatedUniqueIndex(err: unknown): string | null {
  type PgError = { code?: string; constraint_name?: string };
  const e = err as (PgError & { cause?: PgError }) | null;
  const code = e?.code ?? e?.cause?.code;
  if (code !== "23505") return null;
  return e?.constraint_name ?? e?.cause?.constraint_name ?? "";
}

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

  // The plan that applies is the organisation's. The copy on the restaurant
  // row is left out, so no screen shows a plan that is not the real one.
  const { plan: _planCopy, ...restaurant } = row.restaurant;
  void _planCopy;
  return Response.json({ ...restaurant, orgName: row.orgName, orgPlan: row.orgPlan });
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
      customDomain: restaurants.customDomain,
      orgId: restaurants.orgId,
      plan: restaurants.plan,
      status: restaurants.status,
    })
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);

  if (!current) return apiError("NOT_FOUND", { error: NOT_FOUND });

  // Into the archive and out of it only through the archive and restore
  // routes: they free and take the place in the plan.
  if (data.status !== undefined && data.status !== current.status) {
    if (current.status === "archived") {
      return apiError("RESTAURANT_IS_ARCHIVED", { errors: { status: "Bitte stellen Sie das Restaurant zuerst wieder her." } });
    }
    if (data.status === "archived") {
      const message = "Bitte archivieren Sie das Restaurant über „Archivieren“, nicht über den Status.";
      return badRequest(message, { status: message });
    }
  }

  // The plan that counts is the organisation's (limits, quota, price). The
  // copy on the restaurant can only be brought in line with it, so nobody
  // "upgrades" one restaurant here and wonders why nothing changes.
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
  if (data.plan !== undefined) updates.plan = data.plan;
  if (data.status !== undefined) updates.status = data.status;
  if (data.primaryColor !== undefined) updates.primaryColor = data.primaryColor;
  if (data.logoUrl !== undefined) updates.logoUrl = data.logoUrl;
  if (data.heroImageUrl !== undefined) updates.heroImageUrl = data.heroImageUrl;
  if (data.trialEndsAt !== undefined) {
    updates.trialEndsAt = data.trialEndsAt === null ? null : new Date(data.trialEndsAt);
  }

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

  if (data.customDomain !== undefined) {
    const customDomain = data.customDomain || null;
    if (customDomain !== null && customDomain !== current.customDomain) {
      // Platzeo's own names (and everything below them) are served by the
      // app itself; as a custom domain they would shadow another tenant.
      if (isPlatzeoHost(customDomain)) {
        return apiError("DOMAIN_RESERVED", {
          error: DOMAIN_RESERVED,
          errors: { customDomain: DOMAIN_RESERVED },
        });
      }
      const [taken] = await db
        .select({ id: restaurants.id })
        .from(restaurants)
        .where(and(eq(restaurants.customDomain, customDomain), ne(restaurants.id, current.id)))
        .limit(1);
      if (taken) return conflict("DOMAIN_TAKEN", DOMAIN_TAKEN, "customDomain");
    }
    updates.customDomain = customDomain;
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
      if (joinsOrgId) await assertRestaurantLimit(tx, joinsOrgId);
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
        const date = (d: Date | null) => (d ? formatBerlinDate(d) : null);
        await recordEvent(
          ctx,
          {
            action: "platform.restaurant.updated",
            restaurantId: row.id,
            organisationId: row.orgId,
            entity: { type: "restaurant", id: row.id, label: row.name },
            changes: [
              ...diff(before, row, ["name", "slug", "customDomain", "status", "city", "country", "primaryColor"]),
              ...change("plan", planLabel(before.plan), planLabel(row.plan)),
              // The organisation by name, not by id.
              ...(moved
                ? change(
                    "organisation",
                    await organisationName(before.orgId, tx),
                    await organisationName(row.orgId, tx),
                  )
                : []),
              ...change("trialEndsAt", date(before.trialEndsAt), date(row.trialEndsAt)),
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
            // A lock, or another organisation, changes who may open the restaurant.
            ...(before.status !== row.status || moved ? { reauthorize: { everyone: true } } : {}),
          },
          tx,
        );
      }
      return row;
    });
  } catch (err) {
    if (err instanceof RestaurantLimitError) {
      return Response.json(
        { error: err.message, code: err.code, errors: { orgId: err.message } },
        { status: 409 },
      );
    }
    // Two requests raced for the same slug or domain.
    const index = violatedUniqueIndex(err);
    if (index === "restaurants_custom_domain_idx") {
      return conflict("DOMAIN_TAKEN", DOMAIN_TAKEN, "customDomain");
    }
    if (index !== null) return conflict("SLUG_TAKEN", SLUG_TAKEN, "slug");
    throw err;
  }

  if (!updated) return apiError("NOT_FOUND", { error: NOT_FOUND });

  return Response.json(updated);
}
