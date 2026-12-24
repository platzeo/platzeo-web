/** Who needs a second step, asked for one person or for a whole organisation. */
import { and, asc, eq, exists, isNotNull, isNull, notInArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants, userRestaurants, userTwoFactor, users } from "@/lib/db/schema";
import { organisationRequiresSql, twoFactorRequirement, type TwoFactorRequirement } from "./requirement";

export async function isTwoFactorRequired(user: { id: string; role: string }): Promise<TwoFactorRequirement> {
  const [row] = await db
    .select({ organisationRequires: organisationRequiresSql(user.id) })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  return twoFactorRequirement({ role: user.role, organisationRequires: row?.organisationRequires ?? false });
}

export type OrganisationTwoFactor = {
  required: boolean;
  /** Names of the people in the organisation who have no second step yet. */
  without: string[];
};

/** The rule of an organisation and who has not set the second step up. Platform staff are not listed. */
export async function organisationTwoFactor(orgId: string): Promise<OrganisationTwoFactor | null> {
  const [org] = await db
    .select({ required: organisations.requireTwoFactor })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  if (!org) return null;
  const people = await db
    .select({ firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(users)
    .leftJoin(userTwoFactor, and(eq(userTwoFactor.userId, users.id), isNotNull(userTwoFactor.enabledAt)))
    .where(
      and(
        isNull(userTwoFactor.userId),
        notInArray(users.role, ["platform_admin", "platform_support"]),
        or(
          eq(users.orgId, orgId),
          exists(
            db
              .select({ id: restaurants.id })
              .from(userRestaurants)
              .innerJoin(restaurants, eq(restaurants.id, userRestaurants.restaurantId))
              .where(and(eq(userRestaurants.userId, users.id), eq(restaurants.orgId, orgId))),
          ),
        ),
      ),
    )
    .orderBy(asc(users.lastName), asc(users.firstName));
  return {
    required: org.required,
    without: people.map((p) => `${p.firstName} ${p.lastName}`.trim() || p.email),
  };
}
