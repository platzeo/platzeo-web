/**
 * Reading the audit log, for the page in the admin (one restaurant) and the
 * one under /platform (everything).
 *
 * Pagination is by keyset on (created_at, id), newest first, so page 400 of
 * a year of entries costs the same as page 1. Every branch of the restaurant
 * query can use an index and is limited on its own before the branches are
 * merged.
 */
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLog, organisations, restaurants, userRestaurants, users } from "@/lib/db/schema";
import { addDaysStr, zonedMidnight } from "@/lib/dates";
import { isAuditArea, type AuditArea } from "./catalogue";

export type AuditEntry = {
  id: number;
  createdAt: string;
  restaurantId: string | null;
  organisationId: string | null;
  area: string;
  action: string;
  actorKind: string;
  actorUserId: string | null;
  actorName: string;
  actorVia: string | null;
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  summary: string;
  changes: { field: string; from: unknown; to: unknown }[] | null;
  /** Only on the platform page. */
  restaurantName?: string | null;
  organisationName?: string | null;
};

export type AuditFilter = {
  area: AuditArea | null;
  /** A user id: what this person did, and what was done to their account. */
  person: string | null;
  /** YYYY-MM-DD, restaurant time, both inclusive. */
  from: string | null;
  to: string | null;
  q: string | null;
  cursor: { at: string; id: number } | null;
  limit: number;
};

export const AUDIT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function encodeCursor(entry: { createdAt: string; id: number }): string {
  return Buffer.from(`${entry.createdAt}|${entry.id}`).toString("base64url");
}

function decodeCursor(value: string | null): AuditFilter["cursor"] {
  if (!value) return null;
  try {
    const [at, id] = Buffer.from(value, "base64url").toString("utf8").split("|");
    if (!at || Number.isNaN(Date.parse(at)) || !/^\d+$/.test(id ?? "")) return null;
    return { at, id: Number(id) };
  } catch {
    return null;
  }
}

/** Read the filter from a query string. Anything malformed is ignored. */
export function parseAuditFilter(params: URLSearchParams): AuditFilter {
  const area = params.get("area");
  const person = params.get("person");
  const from = params.get("from");
  const to = params.get("to");
  const q = (params.get("q") ?? "").trim().slice(0, 100);
  const limit = Number(params.get("limit") ?? AUDIT_PAGE_SIZE);
  return {
    area: isAuditArea(area) ? area : null,
    person: isUuid(person) ? person : null,
    from: from && DATE_RE.test(from) ? from : null,
    to: to && DATE_RE.test(to) ? to : null,
    q: q || null,
    cursor: decodeCursor(params.get("cursor")),
    limit: Number.isFinite(limit) ? Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit))) : AUDIT_PAGE_SIZE,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Conditions every branch shares. `a` is the table alias. */
function commonConditions(filter: AuditFilter): SQL[] {
  const out: SQL[] = [];
  if (filter.area === "billing") {
    // What the platform changed about an organisation's billing (exemption,
    // trial end, credits, a replayed Stripe event) is filed under "Plattform"
    // and belongs under "Abrechnung" just as much.
    out.push(sql`(a.area = 'billing' OR a.action LIKE 'platform.billing.%')`);
  } else if (filter.area) {
    out.push(sql`a.area = ${filter.area}`);
  }
  if (filter.person) {
    out.push(
      sql`(a.actor_user_id = ${filter.person}::uuid OR (a.entity_type = 'user' AND a.entity_id = ${filter.person}))`,
    );
  }
  if (filter.from) out.push(sql`a.created_at >= ${zonedMidnight(filter.from).toISOString()}::timestamptz`);
  if (filter.to) {
    out.push(sql`a.created_at < ${zonedMidnight(addDaysStr(filter.to, 1)).toISOString()}::timestamptz`);
  }
  if (filter.q) {
    const pattern = `%${escapeLike(filter.q)}%`;
    out.push(
      sql`(a.summary ILIKE ${pattern} OR a.actor_name ILIKE ${pattern} OR a.entity_label ILIKE ${pattern})`,
    );
  }
  if (filter.cursor) {
    out.push(sql`(a.created_at, a.id) < (${filter.cursor.at}::timestamptz, ${filter.cursor.id})`);
  }
  return out;
}

function all(conditions: SQL[]): SQL {
  return conditions.length ? sql.join(conditions, sql` AND `) : sql`TRUE`;
}

type Row = {
  id: number | string;
  created_at: Date | string;
  restaurant_id: string | null;
  organisation_id: string | null;
  area: string;
  action: string;
  actor_kind: string;
  actor_user_id: string | null;
  actor_name: string;
  actor_via: string | null;
  entity_type: string | null;
  entity_id: string | null;
  entity_label: string | null;
  summary: string;
  changes: AuditEntry["changes"];
  restaurant_name?: string | null;
  organisation_name?: string | null;
};

function toEntry(row: Row): AuditEntry {
  return {
    id: Number(row.id),
    createdAt: new Date(row.created_at).toISOString(),
    restaurantId: row.restaurant_id,
    organisationId: row.organisation_id,
    area: row.area,
    action: row.action,
    actorKind: row.actor_kind,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name,
    actorVia: row.actor_via,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityLabel: row.entity_label,
    summary: row.summary,
    changes: row.changes,
    ...(row.restaurant_name !== undefined ? { restaurantName: row.restaurant_name } : {}),
    ...(row.organisation_name !== undefined ? { organisationName: row.organisation_name } : {}),
  };
}

export type AuditPage = { entries: AuditEntry[]; nextCursor: string | null };

function page(rows: Row[], limit: number): AuditPage {
  const entries = rows.slice(0, limit).map(toEntry);
  const more = rows.length > limit;
  return { entries, nextCursor: more && entries.length ? encodeCursor(entries[entries.length - 1]) : null };
}

const COLUMNS = sql`a.id, a.created_at, a.restaurant_id, a.organisation_id, a.area, a.action, a.actor_kind,
  a.actor_user_id, a.actor_name, a.actor_via, a.entity_type, a.entity_id, a.entity_label, a.summary, a.changes`;

/**
 * What an owner sees for one restaurant:
 *  1. everything recorded for the restaurant;
 *  2. what happened to the subscription of its organisation (the billing
 *     entity is the organisation: what an owner did about it from any of
 *     its restaurants, state changes by Stripe and the cron, and what the
 *     platform changed about its billing);
 *  3. sign-ins of the people who are in its team now.
 */
export async function listRestaurantAudit(
  scope: { restaurantId: string; organisationId: string | null },
  filter: AuditFilter,
): Promise<AuditPage> {
  const take = filter.limit + 1;
  const common = commonConditions(filter);
  const order = sql`ORDER BY a.created_at DESC, a.id DESC LIMIT ${take}`;

  const branches: SQL[] = [
    sql`(SELECT ${COLUMNS} FROM audit_log a
         WHERE ${all([sql`a.restaurant_id = ${scope.restaurantId}::uuid`, ...common])} ${order})`,
  ];
  if (scope.organisationId) {
    branches.push(
      sql`(SELECT ${COLUMNS} FROM audit_log a
           WHERE ${all([
             sql`a.organisation_id = ${scope.organisationId}::uuid`,
             // Not the restaurant itself: the first branch has those.
             sql`a.restaurant_id IS DISTINCT FROM ${scope.restaurantId}::uuid`,
             // The subscription belongs to the organisation: what an owner did
             // about it from another restaurant counts here too.
             sql`(a.area = 'billing' OR (a.restaurant_id IS NULL AND (a.action LIKE 'platform.billing.%' OR a.action LIKE 'platform.organisation.%')))`,
             ...common,
           ])} ${order})`,
    );
  }
  const members = sql`(SELECT ur.user_id FROM user_restaurants ur WHERE ur.restaurant_id = ${scope.restaurantId}::uuid)`;
  const memberIds = sql`(SELECT ur.user_id::text FROM user_restaurants ur WHERE ur.restaurant_id = ${scope.restaurantId}::uuid)`;
  branches.push(
    sql`(SELECT ${COLUMNS} FROM audit_log a
         WHERE ${all([
           sql`a.restaurant_id IS NULL`,
           sql`a.action LIKE 'auth.%'`,
           sql`(a.actor_user_id IN ${members} OR (a.entity_type = 'user' AND a.entity_id IN ${memberIds}))`,
           ...common,
         ])} ${order})`,
  );

  const rows = (await db.execute(
    sql`SELECT * FROM (${sql.join(branches, sql` UNION ALL `)}) merged
        ORDER BY created_at DESC, id DESC LIMIT ${take}`,
  )) as unknown as Row[];
  return page(rows, filter.limit);
}

/** Everything, for the platform. Optional restaurant / organisation filter. */
export async function listPlatformAudit(
  scope: { restaurantId: string | null; organisationId: string | null },
  filter: AuditFilter,
): Promise<AuditPage> {
  const take = filter.limit + 1;
  const conditions = commonConditions(filter);
  if (scope.restaurantId) conditions.push(sql`a.restaurant_id = ${scope.restaurantId}::uuid`);
  if (scope.organisationId) conditions.push(sql`a.organisation_id = ${scope.organisationId}::uuid`);

  const rows = (await db.execute(
    sql`SELECT ${COLUMNS}, r.name AS restaurant_name, o.name AS organisation_name
        FROM audit_log a
        LEFT JOIN restaurants r ON r.id = a.restaurant_id
        LEFT JOIN organisations o ON o.id = a.organisation_id
        WHERE ${all(conditions)}
        ORDER BY a.created_at DESC, a.id DESC LIMIT ${take}`,
  )) as unknown as Row[];
  return page(rows, filter.limit);
}

export type AuditPerson = { id: string; name: string };

/** The people the "person" filter offers: the team, and who else acted lately. */
export async function listRestaurantAuditPeople(restaurantId: string): Promise<AuditPerson[]> {
  const team = await db
    .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .where(eq(userRestaurants.restaurantId, restaurantId));
  const people = new Map<string, string>();
  for (const m of team) people.set(m.id, `${m.firstName} ${m.lastName}`.trim() || m.email);

  // Former members, organisation owners and platform staff who acted here.
  const others = (await db.execute(
    sql`SELECT DISTINCT ON (a.actor_user_id) a.actor_user_id AS id,
               coalesce(nullif(trim(u.first_name || ' ' || u.last_name), ''), a.actor_name) AS name
        FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.restaurant_id = ${restaurantId}::uuid AND a.actor_user_id IS NOT NULL
          AND a.created_at > now() - interval '90 days'
        ORDER BY a.actor_user_id, a.created_at DESC`,
  )) as unknown as { id: string; name: string }[];
  for (const o of others) if (!people.has(o.id)) people.set(o.id, o.name);

  return [...people].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name, "de"));
}

/** Restaurants and organisations for the filter of the platform page. */
export async function listPlatformAuditTargets(): Promise<{
  restaurants: { id: string; name: string; organisationId: string | null }[];
  organisations: { id: string; name: string }[];
}> {
  const [restaurantRows, organisationRows] = await Promise.all([
    db
      .select({ id: restaurants.id, name: restaurants.name, organisationId: restaurants.orgId })
      .from(restaurants)
      .orderBy(restaurants.name),
    db.select({ id: organisations.id, name: organisations.name }).from(organisations).orderBy(organisations.name),
  ]);
  return { restaurants: restaurantRows, organisations: organisationRows };
}

/** Is there any entry at all? Lets the page tell "nothing yet" from "nothing matches". */
export async function restaurantHasAudit(restaurantId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(eq(auditLog.restaurantId, restaurantId))
    .limit(1);
  return !!row;
}
