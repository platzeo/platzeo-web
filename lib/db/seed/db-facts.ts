import type postgres from "postgres";
import { userRoleEnum } from "../schema";

/**
 * user_role values that exist both in schema.ts and in the database. While a
 * migration that adds roles is on its way the two can differ; a user can
 * only be seeded for a role both sides know.
 */
export async function databaseUserRoles(client: postgres.Sql): Promise<Set<string>> {
  const rows = await client<{ label: string }[]>`
    SELECT e.enumlabel AS label
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'user_role'`;
  const inDatabase = new Set(rows.map((r) => r.label));
  return new Set((userRoleEnum.enumValues as readonly string[]).filter((role) => inDatabase.has(role)));
}
