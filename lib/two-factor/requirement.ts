/**
 * Who has to have a second step: platform admins always, and everybody who
 * belongs to an organisation whose owner asks for it, through the account or
 * through a membership in one of its restaurants. Checked on every request
 * (lib/permissions/identity.ts): without it a session reaches only the setup.
 */
import { sql } from "drizzle-orm";

/** Set by proxy.ts on requests for the admin and the platform area. */
export const REQUESTED_PATH_HEADER = "x-platzeo-requested-path";

export type TwoFactorRequirement = "platform" | "organisation" | null;

export function twoFactorRequirement(account: {
  role: string;
  organisationRequires: boolean;
}): TwoFactorRequirement {
  if (account.role === "platform_admin") return "platform";
  return account.organisationRequires ? "organisation" : null;
}

/** SQL: does an organisation of this account ask for the second step? */
export const organisationRequiresSql = (userId: string) => sql<boolean>`exists (
  select 1 from organisations o
  where o.require_two_factor
    and (
      o.id = (select u.org_id from users u where u.id = ${userId})
      or o.id in (
        select r.org_id from user_restaurants ur
        join restaurants r on r.id = ur.restaurant_id
        where ur.user_id = ${userId}
      )
    )
)`;

/** SQL: has this account a second step? */
export const twoFactorOnSql = (userId: string) => sql<boolean>`exists (
  select 1 from user_two_factor t where t.user_id = ${userId} and t.enabled_at is not null
)`;
