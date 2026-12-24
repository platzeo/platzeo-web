import { type NextRequest } from "next/server";
import { slugHeldByRedirect } from "@/lib/slug-redirects";
import { db } from "@/lib/db";
import { restaurants, users, userRestaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { rateLimitDb } from "@/lib/api-rate-limit";
// Turns the validator's own English texts ("Too big: expected number to be
// <=100") into German sentences; messages the schema names are kept.
import { fieldErrors } from "@/lib/api-errors";
import { clientIp } from "@/lib/security";
import { PASSWORD_MIN_LENGTH } from "@/lib/account";
import { sendVerificationMail } from "@/lib/email-verification";
import { forgetGoogleIdentity, googleIdentity } from "@/lib/google-signup";
import { issueLoginTicket } from "@/lib/sign-in-links";
import { createTrialOrganisation } from "@/lib/billing/organisation";
import { logStatusChange, restaurantStatusChange } from "@/lib/billing/status-log";
import { isPlanId, type PlanId } from "@/lib/billing/plans";
import { change, recordEvent } from "@/lib/events";
import { planLabel } from "@/lib/events/billing";
import { restaurantNameSchema, restaurantSlugSchema } from "@/lib/organisation/restaurant-input";
import { NEW_RESTAURANT } from "@/lib/organisation/setup";
import { addressHeldForUndo } from "@/lib/email-change";

// Length limits follow the column sizes, so nothing reaches the database
// that it would refuse.
const signupSchema = z.object({
  firstName: z.string().trim().min(1, "Vorname ist erforderlich").max(100, "Vorname ist zu lang"),
  lastName: z.string().trim().min(1, "Nachname ist erforderlich").max(100, "Nachname ist zu lang"),
  // Stored lower-cased: login and password reset look addresses up that way.
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(255, "E-Mail-Adresse ist zu lang")
    .email("Ungültige E-Mail-Adresse"),
  // Not needed when Google confirmed the address in this browser
  // (lib/google-signup.ts); the account then signs in with Google or a code.
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, "Das Passwort muss mindestens 8 Zeichen lang sein")
    .max(200, "Das Passwort darf höchstens 200 Zeichen lang sein")
    .optional(),
  // Name and web address follow the same rules as "add a restaurant".
  restaurantName: restaurantNameSchema,
  slug: restaurantSlugSchema,
  city: z.string().trim().max(255).optional(),
  phone: z.string().trim().max(50).optional(),
  confirmationMode: z
    .enum(["instant", "request"])
    .optional()
    .default("instant"),
  slotIntervalMinutes: z.number().int().min(5).max(240).optional().default(30),
  maxPartySize: z.number().int().min(1).max(100).optional().default(8),
  // The plan the visitor picked on the pricing page. It is only noted on the
  // organisation; nothing is charged until the owner books it on the billing
  // page. Without it the organisation starts as Starter.
  plan: z.custom<PlanId>(isPlanId, "Unbekannter Tarif").optional(),
});

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const code = e?.code ?? e?.cause?.code;
  const name = e?.constraint_name ?? e?.cause?.constraint_name;
  return code === "23505" && name === constraint;
}

const SIGNUPS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  // Signup is open to the internet, creates a tenant and sends mail.
  const limit = await rateLimitDb(`signup:ip:${clientIp(request)}`, SIGNUPS_PER_HOUR, HOUR_MS);
  if (!limit.ok) {
    return Response.json(
      {
        error: "rate_limited",
        message: "Zu viele Registrierungen. Bitte versuchen Sie es später erneut.",
      },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return Response.json(
      {
        error: "Validation failed",
        message: Object.values(errors)[0] ?? "Bitte überprüfen Sie Ihre Eingaben.",
        errors,
      },
      { status: 400 },
    );
  }

  const data = parsed.data;

  // Whether a slug is taken is public anyway: every booking page answers on it.
  const [existingRestaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, data.slug))
    .limit(1);
  // An old address of another restaurant that still redirects is taken too.
  if (existingRestaurant || (await slugHeldByRedirect(data.slug))) {
    return Response.json(
      { error: "slug_taken", message: "Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere." },
      { status: 409 },
    );
  }

  // Google confirmed this address in this browser: no password and no
  // confirmation mail needed.
  const google = await googleIdentity();
  const viaGoogle = google?.email === data.email;
  if (!viaGoogle && !data.password) {
    return Response.json(
      {
        error: "Validation failed",
        message: "Bitte legen Sie ein Passwort fest.",
        errors: { password: "Bitte legen Sie ein Passwort fest." },
      },
      { status: 400 },
    );
  }

  // An address with an account, or one kept for an account that moved away
  // from it less than seven days ago (FA-2), is taken. The new account signs
  // in at once, so the answer cannot look like a successful signup any more;
  // it says so plainly and points to the login. Nobody signs in with a held
  // address, so that answer says only that it cannot be used now (S2CC-4).
  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  if (existingUser) return emailTaken();
  if (await addressHeldForUndo(data.email)) return emailUnavailable();

  const passwordHash = await bcrypt.hash(data.password ?? crypto.randomUUID(), 12);
  let created: { restaurantId: string; userId: string; firstName: string };
  try {
    // Organisation, restaurant, owner and membership are created together
    // or not at all.
    created = await db.transaction(async (tx) => {
      // The organisation is the billing entity. It starts on the 14-day
      // trial, which ends at 23:59 Europe/Berlin on day 14 (decision B7).
      const org = await createTrialOrganisation(tx, {
        name: data.restaurantName,
        billingEmail: data.email,
        plan: data.plan,
        cause: "signup",
      });

      const [restaurant] = await tx
        .insert(restaurants)
        .values({
          orgId: org.id,
          name: data.restaurantName,
          slug: data.slug,
          city: data.city ?? "",
          country: "DE",
          phone: data.phone ?? "",
          // The restaurant's contact address starts empty. The address typed
          // here is the login of the person who signs up, and nobody has
          // confirmed it yet: as the restaurant's address it appeared on the
          // public page of a restaurant without a phone number, and guests
          // answered to it. The owner enters the restaurant's own address in
          // the profile; `ownerEmail` is internal (platform, billing).
          email: "",
          ownerEmail: data.email,
          // Not bookable until opening hours and a table exist and the owner
          // switches the page on from the first-steps guide (decision B21),
          // like a restaurant added later. The trial lives on the
          // organisation and starts now all the same.
          ...NEW_RESTAURANT,
          confirmationMode: data.confirmationMode,
          slotIntervalMinutes: data.slotIntervalMinutes,
          maxPartySize: data.maxPartySize,
        })
        .returning({ id: restaurants.id, orgId: restaurants.orgId, status: restaurants.status });
      await logStatusChange(tx, restaurantStatusChange("signup", restaurant, null, restaurant.status));

      const [user] = await tx
        .insert(users)
        .values({
          orgId: org.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          passwordHash,
          hasPassword: !!data.password,
          emailVerifiedAt: viaGoogle ? new Date() : null,
          // Whoever signs up owns the organisation (decision B18): the
          // account role lets them add the restaurants their plan includes.
          // Inside the first restaurant they are its owner by membership.
          role: "org_owner",
        })
        .returning({ id: users.id, firstName: users.firstName });

      await tx.insert(userRestaurants).values({
        userId: user.id,
        restaurantId: restaurant.id,
        role: "restaurant_owner",
      });

      await recordEvent(
        {
          user: {
            id: user.id,
            firstName: data.firstName,
            lastName: data.lastName,
            email: data.email,
          },
        },
        {
          action: "signup.completed",
          restaurantId: restaurant.id,
          organisationId: org.id,
          entity: { type: "restaurant", id: restaurant.id, label: data.restaurantName },
          changes: [...change("slug", null, data.slug), ...change("plan", null, planLabel(org.plan))],
        },
        tx,
      );

      return { restaurantId: restaurant.id, userId: user.id, firstName: user.firstName };
    });
  } catch (err) {
    // Two requests raced for the same slug or address.
    if (isUniqueViolation(err, "restaurants_slug_idx")) {
      return Response.json(
        { error: "slug_taken", message: "Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere." },
        { status: 409 },
      );
    }
    if (isUniqueViolation(err, "users_email_idx")) return emailTaken();
    console.error("[signup] failed:", err);
    return Response.json(
      { error: "signup_failed", message: "Die Registrierung ist fehlgeschlagen. Bitte versuchen Sie es erneut." },
      { status: 500 },
    );
  }

  if (viaGoogle) {
    await forgetGoogleIdentity();
  } else {
    // The owner works in the admin straight away; the booking page waits
    // for this link (app/api/admin/setup).
    void sendVerificationMail(
      { id: created.userId, email: data.email, firstName: created.firstName },
      data.restaurantName,
    );
  }

  return Response.json(
    {
      restaurantId: created.restaurantId,
      userId: created.userId,
      slug: data.slug,
      // The page signs in with it (lib/sign-in-links.ts).
      ticket: await issueLoginTicket(created.userId),
    },
    { status: 201 },
  );
}

function emailTaken(): Response {
  return Response.json(
    {
      error: "email_taken",
      message: "Zu dieser E-Mail-Adresse gibt es bereits ein Konto. Bitte melden Sie sich an.",
      errors: { email: "Zu dieser E-Mail-Adresse gibt es bereits ein Konto." },
    },
    { status: 409 },
  );
}

// An address kept for the undo of an address change (FA-2): no account signs
// in with it, and the answer says no more than the one for a known address.
const EMAIL_UNAVAILABLE =
  "Mit dieser E-Mail-Adresse lässt sich im Moment kein Konto anlegen. Bitte versuchen Sie es später noch einmal oder verwenden Sie eine andere Adresse.";

function emailUnavailable(): Response {
  return Response.json(
    { error: "email_unavailable", message: EMAIL_UNAVAILABLE, errors: { email: EMAIL_UNAVAILABLE } },
    { status: 409 },
  );
}

/**
 * GET /api/signup
 * The name and address Google confirmed in this browser, for the form
 * (lib/google-signup.ts); null without.
 */
export async function GET() {
  return Response.json({ google: await googleIdentity() }, { headers: { "Cache-Control": "no-store" } });
}
