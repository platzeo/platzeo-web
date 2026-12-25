import { type NextRequest } from "next/server";
import type { z } from "zod";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { API_ERRORS, apiError, validationError } from "@/lib/api-errors";
import { bookingPageOn, goLiveColumns, goLiveProblem, loadSetupState } from "@/lib/organisation/setup";
import { change } from "@/lib/events";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { newCustomFieldId } from "@/lib/booking-fields";
import { isUniqueViolation } from "@/lib/account";
import { isEmailVerified } from "@/lib/sign-in-links";
import { causeOf, logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";
import { recordEvent, diff, touched, type EventInput } from "@/lib/events";
// One list of names a restaurant may not take, shared with self-signup.
import { SLUG_MAX_LENGTH, SLUG_MIN_LENGTH, isReservedSlug } from "@/app/api/signup/reserved-slugs";
import { activeRedirectsOf, recordSlugChange, slugHeldByRedirect } from "@/lib/slug-redirects";
import { deleteUnusedPictures } from "@/lib/directory/pictures";
import { deleteUnusedMenu } from "@/lib/menu-file";
import { mayStorePicture } from "@/lib/restaurant-image";
import { FOREIGN_IMAGE_MESSAGE } from "@/lib/own-image";
import { shownConnections } from "@/lib/integrations/connections";
import { isNewsletterKind } from "@/lib/integrations/services";
import { compactImpressum, hasImprint, profileFromImpressum } from "@/lib/legal/impressum";
import { accountForPayment, paymentAccountOf } from "@/lib/payments/account";
import { canCharge } from "@/lib/payments/account-state";
import { paymentsConfigured } from "@/lib/payments/config";

type RestaurantUpdate = z.infer<typeof restaurantUpdateSchema>;

// Which permission each settings field needs. A body may touch several
// groups; the caller needs the permission of every group it touches. A field
// added to the schema does not compile until it is listed here.
const PERMISSION_BY_FIELD: Record<keyof RestaurantUpdate, RestaurantPermission> = {
  // Identity and contact
  name: "settings.profile",
  slug: "settings.profile",
  description: "settings.profile",
  address: "settings.profile",
  city: "settings.profile",
  country: "settings.profile",
  phone: "settings.profile",
  email: "settings.profile",

  // Booking rules
  minAdvanceHours: "settings.booking_rules",
  maxAdvanceDays: "settings.booking_rules",
  slotIntervalMinutes: "settings.booking_rules",
  defaultTurnoverMinutes: "settings.booking_rules",
  turnoverByPartySize: "settings.booking_rules",
  bufferMinutes: "settings.booking_rules",
  minPartySize: "settings.booking_rules",
  maxPartySize: "settings.booking_rules",
  sameDayCutoff: "settings.booking_rules",
  guestChangeHours: "settings.booking_rules",
  waitlistEnabled: "settings.booking_rules",
  waitlistOfferMinutes: "settings.booking_rules",
  areaChoiceEnabled: "settings.booking_rules",
  groupRequestsEnabled: "settings.booking_rules",
  requestModeAbovePartySize: "settings.booking_rules",
  confirmationMode: "settings.booking_rules",
  requireEmailVerification: "settings.booking_rules",
  tableWarningMinutes: "settings.booking_rules",
  noShowWarnAfter: "settings.booking_rules",
  noShowAsksFirst: "settings.booking_rules",
  autoNoShowMinutes: "settings.booking_rules",
  // Set next to the texts for guests
  reminderSendAt: "settings.profile",
  guaranteeMode: "settings.booking_rules",
  guaranteeCentsPerPerson: "settings.booking_rules",
  guaranteeFromPartySize: "settings.booking_rules",
  guaranteeDeadlineHours: "settings.booking_rules",
  guaranteePayHours: "settings.booking_rules",

  // Whose public holidays the opening hours offer
  federalState: "settings.hours",

  // Booking page: look, texts, form
  primaryColor: "settings.booking_page",
  logoUrl: "settings.booking_page",
  heroImageUrl: "settings.booking_page",
  bookingPageActive: "settings.booking_page",
  deactivationMessage: "settings.booking_page",
  themeMode: "settings.booking_page",
  fontFamily: "settings.booking_page",
  cornerRadius: "settings.booking_page",
  buttonStyle: "settings.booking_page",
  heroStyle: "settings.booking_page",
  customCss: "settings.booking_page",
  pageTitle: "settings.booking_page",
  welcomeText: "settings.booking_page",
  formHeading: "settings.booking_page",
  stepLabels: "settings.booking_page",
  confirmationMsg: "settings.booking_page",
  pendingMsg: "settings.booking_page",
  footerText: "settings.booking_page",
  bookingLanguage: "settings.booking_page",
  phoneVisible: "settings.booking_page",
  phoneRequired: "settings.booking_page",
  notesVisible: "settings.booking_page",
  occasionVisible: "settings.booking_page",
  occasionOptions: "settings.booking_page",
  customFields: "settings.booking_page",
  termsEnabled: "settings.booking_page",
  termsUrl: "settings.booking_page",
  // Legal links shown on the booking page; its editor saves them.
  impressumUrl: "settings.booking_page",
  privacyUrl: "settings.booking_page",
  // The facts of the generated Impressum, saved by the same editor (M-015).
  impressum: "settings.booking_page",
  newsletterEnabled: "settings.booking_page",
  newsletterLabel: "settings.booking_page",
  guestCountStyle: "settings.booking_page",
  timeSlotStyle: "settings.booking_page",
  ogTitle: "settings.booking_page",
  ogDescription: "settings.booking_page",
  ogImageUrl: "settings.booking_page",
  // The entry in the directory on www.platzeo.de
  directoryListed: "settings.booking_page",
  cuisines: "settings.booking_page",
  directoryText: "settings.booking_page",
  directoryImages: "settings.booking_page",
  menuUrl: "settings.booking_page",

  // Floor plan
  floorPlanElements: "floorplan.edit",
  tablePresets: "floorplan.edit",
};

// One audit entry per group of fields that changed.
const AUDIT_ACTION_BY_PERMISSION: ReadonlyArray<[RestaurantPermission, EventInput["action"]]> = [
  ["settings.profile", "settings.profile.updated"],
  ["settings.booking_rules", "settings.booking_rules.updated"],
  ["settings.hours", "settings.hours.updated"],
  ["settings.booking_page", "settings.booking_page.updated"],
  ["floorplan.edit", "floorplan.updated"],
];

// Long texts, JSON and image paths: the entry says that they changed, not
// what they contain.
const AUDIT_WITHOUT_VALUES: ReadonlySet<string> = new Set<keyof RestaurantUpdate>([
  "description",
  "turnoverByPartySize",
  "logoUrl",
  "heroImageUrl",
  "ogImageUrl",
  "deactivationMessage",
  "customCss",
  "welcomeText",
  "stepLabels",
  "confirmationMsg",
  "pendingMsg",
  "footerText",
  "occasionOptions",
  "customFields",
  "ogDescription",
  "cuisines",
  "directoryText",
  "directoryImages",
  "floorPlanElements",
  "tablePresets",
  "impressum",
]);

/** The smallest party would be larger than the largest one. */
class PartySizesCross extends Error {
  constructor(readonly errors: Record<string, string>) {
    super("party sizes cross");
  }
}

function slugTaken(): Response {
  const message = "Diese Web-Adresse ist bereits vergeben";
  return apiError("SLUG_TAKEN", { error: message, errors: { slug: message } });
}

function slugRefused(message: string): Response {
  return validationError({ slug: message });
}

// The restaurant row as the admin sees it. It holds no billing data since
// migration 0071 (W-101): the Stripe ids are the organisation's.
function restaurantForCaller<R extends Record<string, unknown>>(row: R): Partial<R> {
  // The booking-page switch as guests experience it: a restaurant in setup
  // is never online, whatever the column says (lib/organisation/setup.ts).
  const shown: Record<string, unknown> = { ...row };
  if (typeof row.status === "string" && "bookingPageActive" in row) {
    shown.bookingPageActive = bookingPageOn({
      status: row.status,
      bookingPageActive: row.bookingPageActive as boolean | null,
    });
  }
  return shown as Partial<R>;
}

/** Whether guests can pay here: off (not on this server), none (no Stripe account), unusable, ready. */
async function guestPaymentsOf(orgId: string | null): Promise<"off" | "none" | "unusable" | "ready"> {
  if (!paymentsConfigured()) return "off";
  const account = await paymentAccountOf(orgId);
  return !account?.stripeAccountId ? "none" : canCharge(account) ? "ready" : "unusable";
}

const newsletterConnected = async (restaurantId: string) =>
  (await shownConnections(restaurantId)).some((c) => isNewsletterKind(c.kind));

export async function GET() {
  const ctx = await authorize("settings.read");
  if (ctx instanceof Response) return ctx;

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, ctx.restaurantId))
    .limit(1);

  if (!restaurant) return notFound("Restaurant nicht gefunden");

  return Response.json({
    ...restaurantForCaller(restaurant),
    // Old addresses that still lead here (shown next to the slug field).
    slugRedirects: await activeRedirectsOf(restaurant.id),
    guestPayments: await guestPaymentsOf(restaurant.orgId),
    // The newsletter box is shown to guests only with a service behind it.
    newsletterConnected: await newsletterConnected(restaurant.id),
  });
}

export async function PUT(request: NextRequest) {
  const ctx = await authorize([
    "settings.profile",
    "settings.booking_rules",
    "settings.booking_page",
    "settings.hours",
    "floorplan.edit",
  ]);
  if (ctx instanceof Response) return ctx;

  const body: unknown = await request.json().catch(() => null);

  // Permissions first, by the fields the body names, so a caller who may not
  // change a group learns nothing from validating it.
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const needed = new Set<RestaurantPermission>();
    for (const key of Object.keys(body)) {
      if (Object.prototype.hasOwnProperty.call(PERMISSION_BY_FIELD, key)) {
        needed.add(PERMISSION_BY_FIELD[key as keyof RestaurantUpdate]);
      }
    }
    for (const permission of needed) {
      const denied = await ctx.require(permission);
      if (denied) return denied;
    }
  }

  const parsed = restaurantUpdateSchema.safeParse(body);
  if (!parsed.success) {
    // `errors` has one German message per field for the form; `error` is what
    // a page shows when it has no place for a single field.
    const errors = zodFieldErrors(parsed.error);
    const messages = Object.values(errors);
    return apiError("VALIDATION_FAILED", {
      error: messages.length === 1 ? messages[0] : "Bitte prüfen Sie Ihre Eingaben.",
      errors,
    });
  }

  const slug = parsed.data.slug;
  const slugChanges = slug !== undefined && slug !== ctx.restaurant.slug;
  if (slugChanges) {
    // The same lower limit as at signup; an address the restaurant already
    // has is never refused, only a new one.
    if (slug.length < SLUG_MIN_LENGTH) {
      return slugRefused(
        `Die Web-Adresse braucht mindestens ${SLUG_MIN_LENGTH} Zeichen`,
      );
    }
    if (slug.length > SLUG_MAX_LENGTH) {
      return slugRefused(
        `Die Web-Adresse darf höchstens ${SLUG_MAX_LENGTH} Zeichen lang sein`,
      );
    }
    if (isReservedSlug(slug)) {
      return slugRefused("Diese Web-Adresse ist reserviert. Bitte wählen Sie eine andere.");
    }
    const [other] = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(and(eq(restaurants.slug, slug), ne(restaurants.id, ctx.restaurantId)))
      .limit(1);
    // An old address of another restaurant that still redirects is taken too.
    if (other || (await slugHeldByRedirect(slug, ctx.restaurantId))) return slugTaken();
  }

  // The row as it was, for the audit diff.
  const [before] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, ctx.restaurantId))
    .limit(1);


  // Logo, hero and share image: an upload of this restaurant or a picture
  // the app ships, never another restaurant's upload (S2LP-1). What the row
  // holds already may be saved again unchanged.
  const pictureErrors: Record<string, string> = {};
  for (const key of ["logoUrl", "heroImageUrl", "ogImageUrl"] as const) {
    const value = parsed.data[key];
    if (value === undefined) continue;
    if (!mayStorePicture(value, ctx.restaurantId, before?.[key] ?? null)) pictureErrors[key] = FOREIGN_IMAGE_MESSAGE;
  }
  const known = before?.directoryImages ?? [];
  if (parsed.data.directoryImages?.some((url) => !mayStorePicture(url, ctx.restaurantId, known.includes(url) ? url : null))) {
    pictureErrors.directoryImages = FOREIGN_IMAGE_MESSAGE;
  }
  if (Object.keys(pictureErrors).length > 0) return validationError(pictureErrors);

  const updates: Record<string, unknown> = { updatedAt: new Date(), ...parsed.data };
  // Switched on: reservations of before are not marked (lib/no-shows.ts).
  if (parsed.data.autoNoShowMinutes && before?.autoNoShowMinutes == null) updates.autoNoShowSince = new Date();
  // Empty fields are not stored; an emptied form clears the column.
  if (parsed.data.impressum !== undefined) updates.impressum = compactImpressum(parsed.data.impressum);
  // What the Impressum says fills the empty fields of the profile.
  const fromImpressum =
    parsed.data.impressum && before && ctx.can("settings.profile")
      ? profileFromImpressum(parsed.data.impressum, { ...before, ...parsed.data })
      : {};
  Object.assign(updates, fromImpressum);

  // Switching the booking page on is the same step as the last one of the
  // first-steps guide (POST /api/admin/setup), whichever screen it comes
  // from: refused while opening hours or a table are missing, and a
  // restaurant that was still being set up is in operation afterwards.
  const goesLive = parsed.data.bookingPageActive === true && !!before && !bookingPageOn(before);
  if (goesLive) {
    const setup = await loadSetupState(ctx.restaurantId);
    // An Impressum saved in the same request counts (M-015).
    const imprint = hasImprint({
      impressumUrl: parsed.data.impressumUrl !== undefined ? parsed.data.impressumUrl : before.impressumUrl,
      impressum: parsed.data.impressum !== undefined ? updates.impressum : before.impressum,
    });
    const problem = setup ? goLiveProblem({ ...setup, hasImprint: imprint }) : null;
    if (problem) {
      const message = `${problem.message} Bitte holen Sie das zuerst nach und schalten Sie die Buchungsseite dann ein.`;
      return apiError("SETUP_INCOMPLETE", {
        error: message,
        errors: { bookingPageActive: message },
        missing: problem.missing,
      });
    }
    // A signup that has not confirmed its address cannot publish a page
    // that guests book on (lib/sign-in-links.ts).
    if (!(await isEmailVerified(ctx.user.id))) {
      return apiError("EMAIL_UNVERIFIED", { errors: { bookingPageActive: API_ERRORS.EMAIL_UNVERIFIED.error } });
    }
    Object.assign(updates, goLiveColumns(before.status));
  }

  // Guests can only be asked for a card where the account can take it.
  const { guaranteeMode } = parsed.data;
  if (guaranteeMode && guaranteeMode !== "off" && guaranteeMode !== before?.guaranteeMode) {
    const { usable } = paymentsConfigured() ? await accountForPayment(before?.orgId ?? null) : { usable: false };
    if (!usable) {
      const message = "Dafür braucht es ein Stripe-Konto, das Zahlungen annehmen kann.";
      return apiError("GUARANTEE_NEEDS_ACCOUNT", { error: message, errors: { guaranteeMode: message } });
    }
  }

  // Every custom field is stored with a stable id; answers are matched by it.
  if (parsed.data.customFields) {
    updates.customFields = parsed.data.customFields.map((field) => ({
      ...field,
      id: field.id ?? newCustomFieldId(),
    }));
  }

  let updated: typeof restaurants.$inferSelect | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      // Either of the two may come alone, so they are compared with the row,
      // which stays locked until this change is stored.
      const { minPartySize, maxPartySize } = parsed.data;
      if (minPartySize !== undefined || maxPartySize !== undefined) {
        const [now] = await tx
          .select({ minPartySize: restaurants.minPartySize, maxPartySize: restaurants.maxPartySize })
          .from(restaurants)
          .where(eq(restaurants.id, ctx.restaurantId))
          .for("update");
        const smallest = minPartySize ?? now?.minPartySize ?? 1;
        const largest = maxPartySize ?? now?.maxPartySize ?? smallest;
        if (smallest > largest) {
          throw new PartySizesCross(
            minPartySize !== undefined
              ? { minPartySize: `Höchstens ${largest}, so viele Personen sind online die größte Gruppe` }
              : { maxPartySize: `Mindestens ${smallest}, so viele Personen sind online die kleinste Gruppe` },
          );
        }
      }
      const [row] = await tx
        .update(restaurants)
        .set(updates)
        .where(eq(restaurants.id, ctx.restaurantId))
        .returning();
      // The old address keeps leading here (mails already sent, printed QR
      // codes and embeds carry it), see lib/slug-redirects.ts.
      if (row && slugChanges && before && before.slug !== row.slug) {
        await recordSlugChange(tx, row.id, before.slug, row.slug);
      }
      // Going live ends the setup status (BU-016).
      if (row && before) {
        await logStatusChange(tx, restaurantStatusChange(causeOf(ctx), row, before.status, row.status, row.updatedAt));
      }
      return row;
    });
  } catch (err) {
    // Two restaurants taking the same slug at the same moment: the unique
    // index decides, the loser gets the same answer as above.
    if (slugChanges && isUniqueViolation(err)) return slugTaken();
    if (err instanceof PartySizesCross) return validationError(err.errors);
    throw err;
  }

  if (!updated) return notFound("Restaurant nicht gefunden");

  if (before && parsed.data.directoryImages) {
    // The change is stored; a file that cannot be deleted does not undo it.
    await deleteUnusedPictures(before, updated).catch((err) =>
      console.error("[directory] could not delete unused pictures:", err),
    );
  }

  if (parsed.data.menuUrl !== undefined) await deleteUnusedMenu(updated.id, updated.menuUrl);

  if (before && before.status === "setup" && updated.status === "active") {
    await recordEvent(ctx, {
      action: "restaurant.setup.completed",
      entity: { type: "restaurant", id: updated.id, label: updated.name },
      changes: [
        ...change("bookingPageActive", before.bookingPageActive, updated.bookingPageActive),
        ...change("status", before.status, updated.status),
      ],
    });
  }

  const sentFields = Object.keys({ ...parsed.data, ...fromImpressum }) as (keyof RestaurantUpdate)[];
  for (const [permission, action] of AUDIT_ACTION_BY_PERMISSION) {
    const fields = sentFields.filter((f) => PERMISSION_BY_FIELD[f] === permission);
    if (fields.length === 0) continue;
    // Nothing is recorded for a group whose values stayed the same.
    await recordEvent(ctx, {
      action,
      entity: { type: "restaurant", id: updated.id, label: updated.name },
      changes: [
        ...diff(before, updated, fields.filter((f) => !AUDIT_WITHOUT_VALUES.has(f))),
        ...touched(before, updated, fields.filter((f) => AUDIT_WITHOUT_VALUES.has(f))),
      ],
    });
  }

  return Response.json({
    ...restaurantForCaller(updated),
    slugRedirects: await activeRedirectsOf(updated.id),
    guestPayments: await guestPaymentsOf(updated.orgId),
    newsletterConnected: await newsletterConnected(updated.id),
  });
}
