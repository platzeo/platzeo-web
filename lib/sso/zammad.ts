/**
 * Keeps the helpdesk (Zammad at support.platzeo.de) in step with a Platzeo
 * person: their customer record, and the Platzeo organisation they belong to
 * as a Zammad organisation, so all tickets of one restaurant group sit
 * together.
 *
 * Two callers:
 * - the SSO token endpoint (app/api/sso/token), best effort through
 *   `syncZammadCustomer`: when Zammad cannot be reached the sign-in goes on
 *   and Zammad creates the customer itself, without the organisation;
 * - the support area of the admin (lib/support), through
 *   `ensureZammadCustomer`, which must have the customer before it can act
 *   on their behalf and throws ZammadUnavailable otherwise.
 *
 * What it never does: move a person who already belongs to a Zammad
 * organisation, or touch an agent. Agents are managed in Zammad.
 */
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants, userRestaurants } from "@/lib/db/schema";
import { zammad, zammadConfig, ZammadUnavailable } from "@/lib/zammad/client";
import type { SsoPerson } from "./oidc";

const SYNC_TIMEOUT_MS = 3000;

type ZammadUser = { id: number; email?: string; organization_id?: number | null; roles?: string[] };
type ZammadOrganization = { id: number; name: string; note?: string | null };

/** The Platzeo organisation a person belongs to: their own, else that of their first restaurant. */
export async function organisationOf(person: SsoPerson): Promise<{ id: string; name: string } | null> {
  let orgId = person.orgId;
  if (!orgId) {
    const [first] = await db
      .select({ orgId: restaurants.orgId })
      .from(userRestaurants)
      .innerJoin(restaurants, eq(restaurants.id, userRestaurants.restaurantId))
      .where(eq(userRestaurants.userId, person.id))
      .orderBy(asc(restaurants.createdAt))
      .limit(1);
    orgId = first?.orgId ?? null;
  }
  if (!orgId) return null;
  const [org] = await db
    .select({ id: organisations.id, name: organisations.name })
    .from(organisations)
    .where(eq(organisations.id, orgId))
    .limit(1);
  return org ?? null;
}

/** Marks the Zammad organisation as the one for this Platzeo organisation. */
export function organisationNote(orgId: string): string {
  return `Platzeo-Organisation ${orgId}`;
}

async function zammadOrganisation(org: { id: string; name: string }, timeoutMs?: number): Promise<number | null> {
  const note = organisationNote(org.id);
  // The note carries the Platzeo id, so two organisations with the same
  // name stay apart; the name search only narrows the list down.
  const found = await zammad<ZammadOrganization[]>(
    "GET",
    `organizations/search?${new URLSearchParams({ query: org.name, limit: "50" })}`,
    { timeoutMs },
  );
  const list = Array.isArray(found.data) ? found.data : [];
  const match = list.find((o) => (o.note ?? "").includes(note));
  if (match) return match.id;

  // A Zammad organisation name is unique. When another one already has this
  // name, the Platzeo id tells them apart.
  const taken = list.some((o) => o.name.toLowerCase() === org.name.toLowerCase());
  const name = taken ? `${org.name} (${org.id.slice(0, 8)})` : org.name;
  const created = await zammad<ZammadOrganization>("POST", "organizations", {
    body: { name, note, active: true },
    timeoutMs,
  });
  return created.data?.id ?? null;
}

async function zammadUser(person: SsoPerson, timeoutMs?: number): Promise<ZammadUser | null> {
  const query = `email:"${person.email.replace(/"/g, "")}"`;
  const found = await zammad<ZammadUser[]>(
    "GET",
    `users/search?${new URLSearchParams({ query, limit: "5", expand: "true" })}`,
    { timeoutMs },
  );
  const existing = (Array.isArray(found.data) ? found.data : []).find(
    (u) => (u.email ?? "").toLowerCase() === person.email,
  );
  if (existing) return existing;
  const created = await zammad<ZammadUser>("POST", "users", {
    body: {
      login: person.email,
      email: person.email,
      firstname: person.firstName,
      lastname: person.lastName,
      roles: ["Customer"],
      preferences: { locale: "de-de" },
    },
    timeoutMs,
  });
  if (created.data?.id) return created.data;
  // Created a moment ago by a parallel request, and the search index is
  // behind: one more look.
  if (created.status === 422) {
    const again = await zammad<ZammadUser[]>(
      "GET",
      `users/search?${new URLSearchParams({ query, limit: "5", expand: "true" })}`,
      { timeoutMs },
    );
    return (Array.isArray(again.data) ? again.data : []).find((u) => (u.email ?? "").toLowerCase() === person.email) ?? null;
  }
  return null;
}

/**
 * Makes sure the person has a customer record in Zammad, linked to their
 * organisation. Returns what happened, for the log. Throws ZammadUnavailable
 * when Zammad cannot be asked or the record cannot be made.
 */
export async function ensureZammadCustomer(person: SsoPerson, timeoutMs?: number): Promise<string> {
  const user = await zammadUser(person, timeoutMs);
  if (!user) throw new ZammadUnavailable("customer record not created");
  if ((user.roles ?? []).some((r) => r === "Agent" || r === "Admin")) return "agent, left alone";
  if (user.organization_id) return "user already has an organisation";
  const org = await organisationOf(person);
  if (!org) return "no Platzeo organisation";
  const orgId = await zammadOrganisation(org, timeoutMs);
  if (!orgId) return "organisation not created";
  const updated = await zammad<ZammadUser>("PUT", `users/${user.id}`, {
    body: { organization_id: orgId },
    timeoutMs,
  });
  return updated.status < 300 ? "linked" : `link failed (${updated.status})`;
}

/** Best-effort form of `ensureZammadCustomer` for the sign-in; never throws. */
export async function syncZammadCustomer(person: SsoPerson): Promise<string> {
  if (!zammadConfig()) return "not configured";
  try {
    return await ensureZammadCustomer(person, SYNC_TIMEOUT_MS);
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}
