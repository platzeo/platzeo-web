/**
 * Keeps the helpdesk (Zammad at support.platzeo.de) in step with a person
 * who signs in there with their Platzeo account: their customer record, and
 * the Platzeo organisation they belong to as a Zammad organisation, so all
 * tickets of one restaurant group sit together.
 *
 * It runs while the helpdesk exchanges the sign-in code (app/api/sso/token)
 * and is best effort: when Zammad cannot be reached or answers with an error,
 * the sign-in goes on and Zammad creates the customer itself, without the
 * organisation. Needs ZAMMAD_API_URL and ZAMMAD_API_TOKEN (an API token of a
 * Zammad user with admin.user and admin.organization); without them it does
 * nothing.
 *
 * What it never does: move a person who already belongs to a Zammad
 * organisation, or touch an agent. Agents are managed in Zammad.
 */
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations, restaurants, userRestaurants } from "@/lib/db/schema";
import type { SsoPerson } from "./oidc";

const TIMEOUT_MS = 3000;

type ZammadUser = { id: number; email?: string; organization_id?: number | null; roles?: string[] };
type ZammadOrganization = { id: number; name: string; note?: string | null };

function config(): { url: string; token: string } | null {
  const url = process.env.ZAMMAD_API_URL;
  const token = process.env.ZAMMAD_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ""), token };
}

async function zammad<T>(
  cfg: { url: string; token: string },
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T | null }> {
  const res = await fetch(`${cfg.url}/api/v1/${path}`, {
    method,
    headers: {
      Authorization: `Token token=${cfg.token}`,
      "Content-Type": "application/json",
      // Zammad sits behind the TLS proxy and builds links from this.
      "X-Forwarded-Proto": "https",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data: T | null = null;
  try {
    data = text ? (JSON.parse(text) as T) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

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

async function zammadOrganisation(
  cfg: { url: string; token: string },
  org: { id: string; name: string },
): Promise<number | null> {
  const note = organisationNote(org.id);
  // The note carries the Platzeo id, so two organisations with the same
  // name stay apart; the name search only narrows the list down.
  const found = await zammad<ZammadOrganization[]>(
    cfg,
    "GET",
    `organizations/search?${new URLSearchParams({ query: org.name, limit: "50" })}`,
  );
  const match = (found.data ?? []).find((o) => (o.note ?? "").includes(note));
  if (match) return match.id;

  // A Zammad organisation name is unique. When another one already has this
  // name, the Platzeo id tells them apart.
  const taken = (found.data ?? []).some((o) => o.name.toLowerCase() === org.name.toLowerCase());
  const name = taken ? `${org.name} (${org.id.slice(0, 8)})` : org.name;
  const created = await zammad<ZammadOrganization>(cfg, "POST", "organizations", { name, note, active: true });
  return created.data?.id ?? null;
}

async function zammadUser(cfg: { url: string; token: string }, person: SsoPerson): Promise<ZammadUser | null> {
  const query = `email:"${person.email.replace(/"/g, "")}"`;
  const found = await zammad<ZammadUser[]>(cfg, "GET", `users/search?${new URLSearchParams({ query, limit: "5", expand: "true" })}`);
  const existing = (found.data ?? []).find((u) => (u.email ?? "").toLowerCase() === person.email);
  if (existing) return existing;
  const created = await zammad<ZammadUser>(cfg, "POST", "users", {
    login: person.email,
    email: person.email,
    firstname: person.firstName,
    lastname: person.lastName,
    roles: ["Customer"],
  });
  return created.data?.id ? created.data : null;
}

/**
 * Creates or completes the person's customer record in Zammad. Returns what
 * happened, for the log; never throws.
 */
export async function syncZammadCustomer(person: SsoPerson): Promise<string> {
  const cfg = config();
  if (!cfg) return "not configured";
  try {
    const user = await zammadUser(cfg, person);
    if (!user) return "user not created";
    if ((user.roles ?? []).some((r) => r === "Agent" || r === "Admin")) return "agent, left alone";
    if (user.organization_id) return "user already has an organisation";
    const org = await organisationOf(person);
    if (!org) return "no Platzeo organisation";
    const orgId = await zammadOrganisation(cfg, org);
    if (!orgId) return "organisation not created";
    const updated = await zammad<ZammadUser>(cfg, "PUT", `users/${user.id}`, { organization_id: orgId });
    return updated.status < 300 ? "linked" : `link failed (${updated.status})`;
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}
