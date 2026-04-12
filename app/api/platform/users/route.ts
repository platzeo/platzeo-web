import { db } from "@/lib/db";
import { users, organisations } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { requirePlatformAuth } from "@/lib/api-auth";

export async function GET() {
  const [, errorRes] = await requirePlatformAuth();
  if (errorRes) return errorRes;

  const result = await db
    .select({
      id: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      role: users.role,
      orgId: users.orgId,
      orgName: organisations.name,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .leftJoin(organisations, eq(users.orgId, organisations.id))
    .orderBy(users.createdAt);

  return Response.json(result);
}
