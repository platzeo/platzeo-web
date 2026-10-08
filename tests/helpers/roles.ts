/**
 * A world for the permission tests: two organisations, three restaurants,
 * one account per built-in role and one row of everything that has an id, in
 * restaurant A1 and in the foreign restaurant B1.
 *
 *   org A ── A1 (all members work here), A2 (second restaurant of org A)
 *   org B ── B1 (another customer)
 *
 * Both organisations are billing-exempt, so no billing state gets between a
 * permission and its route.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { login } from "./auth";
import { db, schema } from "./db";
import { uniqueEmail, uniqueSlug } from "./env";
import { createUser, type TestUser } from "./fixtures";
import { request, type CookieJar } from "./http";
import { addDaysStr, todayStr } from "@/lib/dates";
import type { MembershipRole } from "@/lib/permissions/roles";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const token = (bytes = 24) => randomBytes(bytes).toString("base64url");

export type RestaurantRows = {
  restaurant: typeof schema.restaurants.$inferSelect;
  area: typeof schema.areas.$inferSelect;
  tag: typeof schema.tags.$inferSelect;
  table: typeof schema.tables.$inferSelect;
  guest: typeof schema.guests.$inferSelect;
  /** Today, confirmed. */
  reservation: typeof schema.reservations.$inferSelect;
  /** Thirty days ago: outside the day plan. */
  oldReservation: typeof schema.reservations.$inferSelect;
  event: typeof schema.events.$inferSelect;
  signup: typeof schema.eventSignups.$inferSelect;
  category: typeof schema.resourceCategories.$inferSelect;
  resource: typeof schema.resources.$inferSelect;
  resourceBooking: typeof schema.resourceBookings.$inferSelect;
  program: typeof schema.loyaltyPrograms.$inferSelect;
  card: typeof schema.loyaltyCards.$inferSelect;
  reward: typeof schema.loyaltyRewards.$inferSelect;
  webhook: typeof schema.webhooks.$inferSelect;
  customRole: typeof schema.customRoles.$inferSelect;
};

export async function createOrganisation(name: string) {
  const [org] = await db
    .insert(schema.organisations)
    .values({ name, billingEmail: uniqueEmail("billing"), billingExempt: true, billingStatus: "active" })
    .returning();
  return org;
}

/** A restaurant with one row of everything that has an id. */
export async function createFullRestaurant(orgId: string, label: string): Promise<RestaurantRows> {
  const slug = uniqueSlug(label);
  const [restaurant] = await db
    .insert(schema.restaurants)
    .values({
      orgId,
      slug,
      name: `Haus ${label.toUpperCase()}`,
      city: "Frankfurt",
      email: uniqueEmail("haus"),
      status: "active",
      plan: "pro",
    })
    .returning();
  const restaurantId = restaurant.id;

  const [area] = await db.insert(schema.areas).values({ restaurantId, name: "Saal" }).returning();
  const [tag] = await db.insert(schema.tags).values({ restaurantId, name: "Fenster" }).returning();
  const [table] = await db
    .insert(schema.tables)
    .values({ restaurantId, name: "T1", areaId: area.id, minCapacity: 1, maxCapacity: 4 })
    .returning();
  await db.insert(schema.shifts).values(
    Array.from({ length: 7 }, (_, dayOfWeek) => ({
      restaurantId,
      dayOfWeek,
      name: "Durchgehend",
      startTime: "11:00",
      endTime: "22:00",
    })),
  );
  const [guest] = await db
    .insert(schema.guests)
    .values({
      restaurantId,
      firstName: "Greta",
      lastName: `Gast-${label}`,
      email: uniqueEmail("guest"),
      phone: "+49 170 0000000",
    })
    .returning();
  const today = todayStr();
  const [reservation] = await db
    .insert(schema.reservations)
    .values({ restaurantId, guestId: guest.id, tableId: table.id, date: today, time: "19:00", partySize: 2, status: "confirmed" })
    .returning();
  const [oldReservation] = await db
    .insert(schema.reservations)
    .values({ restaurantId, guestId: guest.id, date: addDaysStr(today, -30), time: "19:00", partySize: 2, status: "completed" })
    .returning();

  const inAWeek = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const [event] = await db
    .insert(schema.events)
    .values({
      restaurantId,
      title: "Weinabend",
      slug: uniqueSlug("event"),
      startsAt: inAWeek,
      endsAt: new Date(inAWeek.getTime() + 3 * 3600 * 1000),
    })
    .returning();
  const [signup] = await db
    .insert(schema.eventSignups)
    .values({ eventId: event.id, firstName: "Emil", lastName: "Event", email: uniqueEmail("signup") })
    .returning();

  const [category] = await db
    .insert(schema.resourceCategories)
    .values({ restaurantId, name: "Kegelbahn", slug: uniqueSlug("cat") })
    .returning();
  const [resource] = await db
    .insert(schema.resources)
    .values({ restaurantId, name: "Bahn 1", categoryId: category.id })
    .returning();
  const [resourceBooking] = await db
    .insert(schema.resourceBookings)
    .values({
      restaurantId,
      resourceId: resource.id,
      guestId: guest.id,
      startsAt: inAWeek,
      endsAt: new Date(inAWeek.getTime() + 3600 * 1000),
    })
    .returning();

  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({ restaurantId, slug: token(6).replace(/[^a-z0-9]/gi, "x").toLowerCase().slice(0, 8), active: true })
    .returning();
  const [card] = await db
    .insert(schema.loyaltyCards)
    .values({ programId: program.id, guestId: guest.id, cardNumber: `C-${token(6)}`, qrToken: token(24) })
    .returning();
  const [reward] = await db
    .insert(schema.loyaltyRewards)
    .values({ programId: program.id, title: "Espresso" })
    .returning();

  const [webhook] = await db
    .insert(schema.webhooks)
    .values({
      restaurantId,
      name: "Kasse",
      url: "https://hooks.example.test/platzeo",
      secret: token(24),
      headers: { Authorization: `Bearer secret-${label}` },
    })
    .returning();

  const [customRole] = await db
    .insert(schema.customRoles)
    .values({
      restaurantId,
      name: "Schichtleitung",
      description: "Tagesgeschäft und Gäste",
      permissions: ["reservations.read", "reservations.read_all", "reservations.status", "guests.read", "settings.read"],
    })
    .returning();

  return {
    restaurant,
    area,
    tag,
    table,
    guest,
    reservation,
    oldReservation,
    event,
    signup,
    category,
    resource,
    resourceBooking,
    program,
    card,
    reward,
    webhook,
    customRole,
  };
}

/** Add a membership (built-in role, or a custom role of that restaurant). */
export async function addMember(
  userId: string,
  restaurantId: string,
  role: MembershipRole,
  options: { customRoleId?: string; createdAt?: Date } = {},
) {
  await db.insert(schema.userRestaurants).values({
    userId,
    restaurantId,
    role,
    customRoleId: options.customRoleId ?? null,
    ...(options.createdAt ? { createdAt: options.createdAt } : {}),
  });
}

/** A paired staff-app device with a live session. `permissions: null` = no extra limit. */
export async function pairDevice(
  userId: string,
  restaurantId: string,
  permissions: string[] | null = null,
): Promise<{ token: string; deviceId: string }> {
  const [device] = await db
    .insert(schema.staffDevices)
    .values({
      userId,
      restaurantId,
      fingerprint: token(16),
      name: "Testgerät",
      platform: "android",
      permissions,
    })
    .returning();
  const value = `plz_staff_${token(32)}`;
  await db.insert(schema.oauthTokens).values({
    clientId: "staff-app",
    userId,
    accessToken: sha256(value),
    deviceId: device.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { token: value, deviceId: device.id };
}

/** An API key of a restaurant with the given scopes. */
export async function createScopedApiKey(
  restaurantId: string,
  scopes: string[],
  userId: string | null = null,
): Promise<{ key: string; id: string }> {
  const key = `plz_live_${token(24)}`;
  const [row] = await db
    .insert(schema.apiKeys)
    .values({ userId, restaurantId, key: sha256(key), name: "Testschlüssel", scopes })
    .returning();
  return { key, id: row.id };
}

/** An OAuth access token as /api/oauth/token would store it. */
export async function createOAuthToken(
  userId: string,
  restaurantId: string | null,
  scope: string,
): Promise<string> {
  await db
    .insert(schema.oauthClients)
    .values({ clientId: "test-client", name: "Test Client", redirectUris: ["http://localhost:9999/cb"] })
    .onConflictDoNothing();
  const value = `plz_at_${token(32)}`;
  await db.insert(schema.oauthTokens).values({
    clientId: "test-client",
    userId,
    restaurantId,
    scope,
    accessToken: sha256(value),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return value;
}

export const MEMBER_ROLES = [
  "restaurant_owner",
  "manager",
  "host",
  "service",
  "accountant",
  "viewer",
] as const satisfies readonly MembershipRole[];

export type RolesWorld = {
  orgA: Awaited<ReturnType<typeof createOrganisation>>;
  orgB: Awaited<ReturnType<typeof createOrganisation>>;
  a1: RestaurantRows;
  a2: RestaurantRows;
  b1: RestaurantRows;
  /** One member of A1 per restaurant-level role. */
  members: Record<(typeof MEMBER_ROLES)[number], TestUser>;
  /** Owner of B1. */
  foreignOwner: TestUser;
  orgOwner: TestUser;
  platformAdmin: TestUser;
  platformSupport: TestUser;
};

export async function buildRolesWorld(): Promise<RolesWorld> {
  const orgA = await createOrganisation("Organisation A");
  const orgB = await createOrganisation("Organisation B");
  const a1 = await createFullRestaurant(orgA.id, "a1");
  const a2 = await createFullRestaurant(orgA.id, "a2");
  const b1 = await createFullRestaurant(orgB.id, "b1");

  const members = {} as RolesWorld["members"];
  for (const role of MEMBER_ROLES) {
    // The account role is deliberately the weakest one: inside a restaurant
    // only the membership may count.
    const user = await createUser({ role: "viewer", orgId: orgA.id, lastName: role });
    await addMember(user.user.id, a1.restaurant.id, role);
    members[role] = user;
  }
  const foreignOwner = await createUser({ role: "viewer", orgId: orgB.id, lastName: "foreign-owner" });
  await addMember(foreignOwner.user.id, b1.restaurant.id, "restaurant_owner");

  const orgOwner = await createUser({ role: "org_owner", orgId: orgA.id });
  const platformAdmin = await createUser({ role: "platform_admin" });
  const platformSupport = await createUser({ role: "platform_support" });

  return { orgA, orgB, a1, a2, b1, members, foreignOwner, orgOwner, platformAdmin, platformSupport };
}

/** Log in and return the jar. */
export function sessionOf(user: TestUser): Promise<CookieJar> {
  return login(user.email, user.password);
}

/**
 * Put an account that works above the restaurant into a restaurant: a
 * platform admin or support account through the time-limited entry, an
 * organisation owner through the same endpoint.
 */
export async function enterRestaurant(jar: CookieJar, restaurantId: string): Promise<number> {
  const res = await request("/api/platform/impersonate", { method: "POST", jar, json: { restaurantId } });
  return res.status;
}

export { randomUUID };
