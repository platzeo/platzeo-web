import { type NextRequest } from "next/server";
import { slugHeldByRedirect } from "@/lib/slug-redirects";
import { db } from "@/lib/db";
import {
  restaurants,
  users,
  userRestaurants,
  passwordResetTokens,
} from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { SIGNUP_FLOOR_MS, answerFloor } from "@/lib/answer-floor";
// Turns the validator's own English texts ("Too big: expected number to be
// <=100") into German sentences; messages the schema names are kept.
import { fieldErrors } from "@/lib/api-errors";
import { sendSignupExistingAccountEmail, sendUserInviteEmail } from "@/lib/email";
import {
  appBaseUrl,
  clientIp,
  generateSecureToken,
  hashToken,
} from "@/lib/security";
import { createTrialOrganisation } from "@/lib/billing/organisation";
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

  // Slug first: whether a slug is taken is public anyway (every booking page
  // answers on it), and checking it before the address keeps the answer for
  // a known address the same as for a new one.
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

  // From here on a known and a new address do different work: one floor
  // under both answers (S2CG-1).
  const hold = answerFloor(SIGNUP_FLOOR_MS);

  // Seed the account with an unreachable random password.  The user sets a real
  // password via the invite email link; there is no auto-login path.
  // Hashed before the address is looked up, so both outcomes take equally long.
  const passwordHash = await bcrypt.hash(crypto.randomUUID(), 12);

  const [existingUser] = await db
    .select({ id: users.id, firstName: users.firstName })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  if (existingUser) {
    const answer = await alreadyRegistered(data.email, existingUser.firstName, data.slug);
    await hold();
    return answer;
  }
  // An address an account moved away from less than seven days ago is kept
  // for it: the link "that was not me" puts it back, and it could not if a
  // new account had taken the address meanwhile (FA-2). Same answer and same
  // mail as for an address with an account.
  const held = await addressHeldForUndo(data.email);
  if (held) {
    return alreadyRegistered(data.email, held.firstName, data.slug);
  }

  const inviteToken = generateSecureToken(32);
  let created: { restaurantId: string; userId: string; firstName: string };
  try {
    // Organisation, restaurant, owner, membership and invite token are
    // created together or not at all.
    created = await db.transaction(async (tx) => {
      // The organisation is the billing entity. It starts on the 14-day
      // trial, which ends at 23:59 Europe/Berlin on day 14 (decision B7).
      const org = await createTrialOrganisation(tx, {
        name: data.restaurantName,
        billingEmail: data.email,
        plan: data.plan,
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
          // Same value as the organisation, which is the one billing reads.
          plan: org.plan,
          // Not bookable until opening hours and a table exist and the owner
          // switches the page on from the first-steps guide (decision B21),
          // like a restaurant added later. The trial lives on the
          // organisation and starts now all the same.
          ...NEW_RESTAURANT,
          confirmationMode: data.confirmationMode,
          slotIntervalMinutes: data.slotIntervalMinutes,
          maxPartySize: data.maxPartySize,
        })
        .returning({ id: restaurants.id });

      const [user] = await tx
        .insert(users)
        .values({
          orgId: org.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          passwordHash,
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

      // Invite token (72 h) - used to set the real password via email link.
      // Stored hashed at rest so a DB read cannot be replayed as a valid link.
      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        token: hashToken(inviteToken),
        purpose: "invite",
        expiresAt: new Date(Date.now() + 72 * HOUR_MS),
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
    if (isUniqueViolation(err, "users_email_idx")) {
      const answer = await alreadyRegistered(data.email, data.firstName, data.slug);
      await hold();
      return answer;
    }
    console.error("[signup] failed:", err);
    return Response.json(
      { error: "signup_failed", message: "Die Registrierung ist fehlgeschlagen. Bitte versuchen Sie es erneut." },
      { status: 500 },
    );
  }

  const inviteUrl = `${appBaseUrl()}/invite?token=${encodeURIComponent(inviteToken)}`;
  sendUserInviteEmail({
    email: data.email,
    firstName: created.firstName,
    inviteUrl,
    restaurantName: data.restaurantName,
    occasion: "signup",
  }).catch((err) =>
    console.error("[signup] Failed to send invite email:", err),
  );

  await hold();

  return Response.json(
    {
      restaurantId: created.restaurantId,
      userId: created.userId,
      slug: data.slug,
    },
    { status: 201 },
  );
}

/**
 * The address already has an account. The answer looks like a successful
 * signup, so the form cannot be used to find out who is a customer; nothing
 * is created, and the owner of the address gets a mail that says so. The ids
 * in the answer are random: a signup client has no use for them, they only
 * keep the two answers the same shape.
 */
async function alreadyRegistered(email: string, firstName: string, slug: string): Promise<Response> {
  // At most one such mail per address and hour, so the form cannot be used
  // to flood someone's inbox.
  if ((await rateLimitDb(`signup:known:${email}`, 1, HOUR_MS)).ok) {
    sendSignupExistingAccountEmail({
      email,
      firstName,
      loginUrl: `${appBaseUrl()}/login`,
      resetUrl: `${appBaseUrl()}/forgot-password`,
    }).catch((err) => console.error("[signup] Failed to send existing-account email:", err));
  }
  return Response.json(
    { restaurantId: crypto.randomUUID(), userId: crypto.randomUUID(), slug },
    { status: 201 },
  );
}
