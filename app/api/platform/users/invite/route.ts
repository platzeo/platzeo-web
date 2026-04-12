import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users, passwordResetTokens } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { sendUserInviteEmail } from "@/lib/email";

export async function POST(request: NextRequest) {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const body = await request.json();

  if (!body.email || !body.firstName || !body.lastName) {
    return Response.json(
      { error: "email, firstName, and lastName are required" },
      { status: 400 }
    );
  }

  // Check if user already exists
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, body.email))
    .limit(1);

  if (existing) {
    return Response.json(
      { error: "A user with this email already exists" },
      { status: 409 }
    );
  }

  // Create user with a random temporary password (unusable without invite link)
  const tempPassword = await bcrypt.hash(crypto.randomUUID(), 10);

  const [user] = await db
    .insert(users)
    .values({
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email,
      passwordHash: tempPassword,
      role: body.role || "host",
      orgId: body.orgId || null,
    })
    .returning({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt,
    });

  // Generate invite token (72h expiry)
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    token,
    expiresAt,
  });

  // Send invite email
  const baseUrl = process.env.AUTH_URL || "http://localhost:3000";
  const inviteUrl = `${baseUrl}/invite?token=${token}`;

  try {
    await sendUserInviteEmail({
      email: user.email,
      firstName: user.firstName,
      inviteUrl,
    });
  } catch (err) {
    console.error("[invite] Failed to send invite email:", err);
  }

  return Response.json(user, { status: 201 });
}
