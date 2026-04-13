import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api-auth";

export async function GET() {
  const [user, errorRes] = await requireAuth();
  if (errorRes) return errorRes;

  const [dbUser] = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt,
      lastLoginAt: users.lastLoginAt,
    })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (!dbUser) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  return Response.json(dbUser);
}

export async function PUT(request: NextRequest) {
  const [user, errorRes] = await requireAuth();
  if (errorRes) return errorRes;

  const body = await request.json();
  const updates: Record<string, unknown> = { updatedAt: new Date() };

  for (const field of ["firstName", "lastName", "email"] as const) {
    if (typeof body[field] === "string" && body[field].trim()) {
      updates[field] = body[field].trim();
    }
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
    });

  if (!updated) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  return Response.json(updated);
}
