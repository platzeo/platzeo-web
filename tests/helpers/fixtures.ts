/**
 * Rows that tests need, written straight to `platzeo_test` with the app's
 * own Drizzle schema.
 *
 * Every helper creates fresh rows with unique slugs and addresses, so tests
 * do not depend on each other or on the order they run in. Where a flow is
 * the thing under test (signup, booking, invites) go through the app
 * instead. Once the seed world is finished, `resetDb({ seed: true })` loads
 * it; these helpers stay useful for the rows a single test wants on top.
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { db, schema } from "./db";
import { uniqueEmail, uniqueSlug } from "./env";
import { giveTwoFactor } from "./two-factor";

export type Restaurant = typeof schema.restaurants.$inferSelect;
export type User = typeof schema.users.$inferSelect;
export type Table = typeof schema.tables.$inferSelect;
export type Shift = typeof schema.shifts.$inferSelect;
export type UserRole = (typeof schema.userRoleEnum.enumValues)[number];

/** Password of every fixture account unless a test passes its own. */
export const DEFAULT_PASSWORD = "Test-Passwort-2026";

// The app stores SHA-256 of bearer tokens and API keys (lib/security.ts).
function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function token(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

// ─── Restaurants ────────────────────────────────────────────────────

/**
 * A restaurant with nothing in it. Active by default, so its booking page is
 * reachable; pass `status`, `trialEndsAt` etc. to model other states.
 */
export async function createRestaurant(
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<Restaurant> {
  const slug = overrides.slug ?? uniqueSlug("r");
  const [restaurant] = await db
    .insert(schema.restaurants)
    .values({
      name: `Testrestaurant ${slug}`,
      city: "Berlin",
      email: uniqueEmail("restaurant"),
      status: "active",
      ...overrides,
      slug,
    })
    .returning();
  return restaurant;
}

export interface BookableRestaurant {
  restaurant: Restaurant;
  tables: Table[];
  shifts: Shift[];
}

/**
 * A restaurant a guest can book right away: open every day from 11:00 to
 * 22:00, three tables (2, 4 and 6 seats), instant confirmation, no e-mail
 * verification and no minimum lead time.
 */
export async function createBookableRestaurant(
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<BookableRestaurant> {
  const restaurant = await createRestaurant({
    minAdvanceHours: 0,
    maxAdvanceDays: 60,
    slotIntervalMinutes: 30,
    defaultTurnoverMinutes: 90,
    bufferMinutes: 0,
    maxPartySize: 6,
    confirmationMode: "instant",
    requireEmailVerification: false,
    ...overrides,
  });
  const shifts = await db
    .insert(schema.shifts)
    .values(
      Array.from({ length: 7 }, (_, dayOfWeek) => ({
        restaurantId: restaurant.id,
        dayOfWeek,
        name: "Durchgehend",
        startTime: "11:00",
        endTime: "22:00",
      })),
    )
    .returning();
  const tables = await db
    .insert(schema.tables)
    .values([
      { restaurantId: restaurant.id, name: "T1", minCapacity: 1, maxCapacity: 2, sortOrder: 1 },
      { restaurantId: restaurant.id, name: "T2", minCapacity: 2, maxCapacity: 4, sortOrder: 2 },
      { restaurantId: restaurant.id, name: "T3", minCapacity: 4, maxCapacity: 6, sortOrder: 3 },
    ])
    .returning();
  return { restaurant, tables, shifts };
}

// ─── Staff accounts ─────────────────────────────────────────────────

export interface TestUser {
  user: User;
  email: string;
  /** Plain password, for `login(email, password)`. */
  password: string;
}

export interface CreateUserOptions {
  role?: UserRole;
  /** Adds a membership in this restaurant with the same role. */
  restaurantId?: string;
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  orgId?: string;
  /** A two-factor login; `login()` and the browser helpers enter its code. Default: platform admins only. */
  twoFactor?: boolean;
}

/** A staff account that can log in. Role defaults to `restaurant_owner`. */
export async function createUser(options: CreateUserOptions = {}): Promise<TestUser> {
  const role = options.role ?? "restaurant_owner";
  const email = (options.email ?? uniqueEmail(role.replace("_", "-"))).toLowerCase();
  const password = options.password ?? DEFAULT_PASSWORD;
  const [user] = await db
    .insert(schema.users)
    .values({
      email,
      firstName: options.firstName ?? "Test",
      lastName: options.lastName ?? role,
      // Cost 4 keeps fixtures fast; the app only ever compares.
      passwordHash: await bcrypt.hash(password, 4),
      role,
      orgId: options.orgId,
      emailVerifiedAt: new Date(),
    })
    .returning();
  if (options.restaurantId) {
    await db
      .insert(schema.userRestaurants)
      .values({ userId: user.id, restaurantId: options.restaurantId, role });
  }
  // A platform admin without it reaches only the setup page.
  if (options.twoFactor ?? role === "platform_admin") await giveTwoFactor(user.id);
  return { user, email, password };
}

/** A platform admin (no restaurant of their own). */
export function createPlatformAdmin(options: CreateUserOptions = {}): Promise<TestUser> {
  return createUser({ ...options, role: "platform_admin" });
}

export interface OwnedRestaurant extends BookableRestaurant {
  owner: TestUser;
}

/** A bookable restaurant together with its owner account. */
export async function createOwnedRestaurant(
  overrides: Partial<typeof schema.restaurants.$inferInsert> = {},
): Promise<OwnedRestaurant> {
  const bookable = await createBookableRestaurant(overrides);
  const owner = await createUser({
    role: "restaurant_owner",
    restaurantId: bookable.restaurant.id,
  });
  return { ...bookable, owner };
}

// ─── Token-based access ─────────────────────────────────────────────

/** The scopes the admin UI gives a new API key. */
export const DEFAULT_API_KEY_SCOPES = ["api.restaurants.read", "api.availability.read"];

/**
 * A public API key (`X-API-Key`) for a restaurant, as the admin UI would
 * issue it. Returns the plain key; only its hash is stored. Pass `scopes`
 * (permission keys from lib/permissions/catalogue.ts) to model a narrower or
 * wider key; `[]` is a key that may do nothing.
 */
export async function createApiKey(
  userId: string,
  restaurantId: string,
  scopes: string[] = DEFAULT_API_KEY_SCOPES,
): Promise<string> {
  const key = `plz_live_${token(24)}`;
  await db
    .insert(schema.apiKeys)
    .values({ userId, restaurantId, key: sha256(key), name: "Test key", scopes });
  return key;
}

export interface StaffTokenOptions {
  /** Bind the session to a registered device of this restaurant. */
  deviceForRestaurantId?: string;
  /** Lifetime in ms; negative for an expired token. Default 1 h. */
  ttlMs?: number;
  revoked?: boolean;
}

/**
 * A staff app session token (`Authorization: Bearer plz_staff_…`), as
 * /api/admin/staff-app/exchange would issue it.
 */
export async function createStaffToken(
  userId: string,
  options: StaffTokenOptions = {},
): Promise<{ token: string; deviceId: string | null }> {
  let deviceId: string | null = null;
  if (options.deviceForRestaurantId) {
    const [device] = await db
      .insert(schema.staffDevices)
      .values({
        userId,
        restaurantId: options.deviceForRestaurantId,
        fingerprint: token(16),
        name: "Test device",
        platform: "android",
      })
      .returning();
    deviceId = device.id;
  }
  const value = `plz_staff_${token(32)}`;
  await db.insert(schema.oauthTokens).values({
    clientId: "staff-app",
    userId,
    accessToken: sha256(value),
    deviceId,
    expiresAt: new Date(Date.now() + (options.ttlMs ?? 3_600_000)),
    revokedAt: options.revoked ? new Date() : null,
  });
  return { token: value, deviceId };
}
