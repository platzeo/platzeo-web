import { type NextRequest } from "next/server";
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
import { sendUserInviteEmail } from "@/lib/email";
import { appBaseUrl, generateSecureToken, hashToken } from "@/lib/security";

const signupSchema = z.object({
  firstName: z.string().min(1, "Vorname ist erforderlich"),
  lastName: z.string().min(1, "Nachname ist erforderlich"),
  email: z.string().email("Ungültige E-Mail-Adresse"),
  restaurantName: z.string().min(1, "Restaurantname ist erforderlich"),
  slug: z
    .string()
    .min(1, "URL-Slug ist erforderlich")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Ungültiger Slug"),
  city: z.string().optional(),
  phone: z.string().optional(),
  confirmationMode: z
    .enum(["instant", "request"])
    .optional()
    .default("instant"),
  slotIntervalMinutes: z.number().int().min(5).optional().default(30),
  maxPartySize: z.number().int().min(1).optional().default(8),
});

function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (key && !out[key]) out[key] = issue.message;
  }
  return out;
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: fieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  const data = parsed.data;

  // Check email uniqueness
  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  if (existingUser) {
    return Response.json(
      {
        error: "email_taken",
        message: "Diese E-Mail-Adresse wird bereits verwendet.",
      },
      { status: 409 },
    );
  }

  // Check slug uniqueness
  const [existingRestaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.slug, data.slug))
    .limit(1);
  if (existingRestaurant) {
    return Response.json(
      { error: "slug_taken", message: "Dieser URL-Slug ist bereits vergeben." },
      { status: 409 },
    );
  }

  // Seed the account with an unreachable random password.  The user sets a real
  // password via the invite email link; there is no auto-login path.
  const passwordHash = await bcrypt.hash(crypto.randomUUID(), 12);

  const trialEndsAt = new Date();
  trialEndsAt.setDate(trialEndsAt.getDate() + 14);

  const [restaurant] = await db
    .insert(restaurants)
    .values({
      name: data.restaurantName,
      slug: data.slug,
      city: data.city ?? "",
      country: "DE",
      phone: data.phone ?? "",
      email: data.email,
      ownerEmail: data.email,
      plan: "starter",
      status: "trial",
      trialEndsAt,
      confirmationMode: data.confirmationMode,
      slotIntervalMinutes: data.slotIntervalMinutes,
      maxPartySize: data.maxPartySize,
    })
    .returning();

  const [user] = await db
    .insert(users)
    .values({
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      passwordHash,
      role: "restaurant_owner",
    })
    .returning();

  await db.insert(userRestaurants).values({
    userId: user.id,
    restaurantId: restaurant.id,
    role: "restaurant_owner",
  });

  // Create invite token (72 h) - used to set the real password via email link.
  // Stored hashed at rest so a DB read cannot be replayed as a valid link.
  const inviteToken = generateSecureToken(32);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    token: hashToken(inviteToken),
    purpose: "invite",
    expiresAt,
  });

  const inviteUrl = `${appBaseUrl()}/invite?token=${encodeURIComponent(inviteToken)}`;
  sendUserInviteEmail({
    email: user.email,
    firstName: user.firstName,
    inviteUrl,
  }).catch((err) =>
    console.error("[signup] Failed to send invite email:", err),
  );

  return Response.json(
    {
      restaurantId: restaurant.id,
      userId: user.id,
      slug: restaurant.slug,
    },
    { status: 201 },
  );
}
