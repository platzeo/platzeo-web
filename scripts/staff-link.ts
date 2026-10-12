/**
 * Mints a staff-app login token for the local database and prints the deep
 * link the Android app opens (platzeo-staff://login?token=…).
 *
 *   node scripts/local.mjs staff-link <slug>
 *        [--user <email>]       onboard a new device for this member (default: the restaurant's owner)
 *        [--device <name|id>]   re-pair an existing device instead (keeps its id)
 *        [--minutes <n>]        lifetime, default 5 like the app
 *        [--db platzeo_test]
 *
 * The row is written with the rules of POST /api/admin/staff-app/generate:
 * the target must be a member of the restaurant, a device must belong to it
 * and must not be locked, the token is 32 random bytes as hex and only its
 * SHA-256 is stored. What the route takes from the session (who generates
 * the token) is the restaurant's owner or a manager here.
 */
import { randomBytes } from "crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../lib/db/schema";
import { checkLocalDatabaseUrl } from "../lib/db/seed/guard";
import { hashToken } from "../lib/security";

const { restaurants, users, userRestaurants, staffDevices, staffLoginTokens } = schema;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main() {
  const args = process.argv.slice(2);
  const slug = args[0];
  if (!slug || slug.startsWith("--")) {
    fail('Usage: node scripts/local.mjs staff-link <slug> [--user <email>] [--device <name|id>] [--minutes <n>]');
  }
  const userEmail = option(args, "--user")?.trim().toLowerCase();
  const deviceArg = option(args, "--device");
  const minutes = Number(option(args, "--minutes") ?? "5");
  if (!Number.isFinite(minutes) || minutes <= 0) fail("--minutes must be a positive number");
  if (userEmail && deviceArg) fail("Use either --user or --device: a device token always belongs to the device's user.");

  // Local docker databases only, like the seed; copies of the audit world
  // (platzeo_audit2, s3_<name>) are allowed too because only a token is added.
  const check = checkLocalDatabaseUrl(process.env.DATABASE_URL, "1", { allowScratch: true });
  if (!check.ok) fail(`Refusing to run: ${check.reason}. Use: node scripts/local.mjs staff-link <slug>`);

  const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });

  try {
    const [restaurant] = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        status: restaurants.status,
        // The trial is the organisation's (W-101).
        pausedReason: schema.organisations.pausedReason,
      })
      .from(restaurants)
      .leftJoin(schema.organisations, eq(schema.organisations.id, restaurants.orgId))
      .where(eq(restaurants.slug, slug))
      .limit(1);
    if (!restaurant) fail(`No restaurant with slug "${slug}" in ${check.database}.`);

    // Who "generates" the token: the route requires owner or manager.
    const [creator] = await db
      .select({ id: users.id, email: users.email })
      .from(userRestaurants)
      .innerJoin(users, eq(users.id, userRestaurants.userId))
      .where(and(eq(userRestaurants.restaurantId, restaurant.id), inArray(userRestaurants.role, ["restaurant_owner", "manager"])))
      .orderBy(asc(userRestaurants.createdAt))
      .limit(1);
    if (!creator) fail(`"${slug}" has no owner or manager who could generate a login token.`);

    let targetUserId: string;
    let targetEmail: string;
    let deviceId: string | null = null;
    let deviceName: string | null = null;

    if (deviceArg) {
      const devices = await db.select().from(staffDevices).where(eq(staffDevices.restaurantId, restaurant.id));
      const device = devices.find((d) => (UUID_RE.test(deviceArg) ? d.id === deviceArg : d.name === deviceArg));
      if (!device) {
        fail(`Device "${deviceArg}" not found in ${slug}. Known devices: ${devices.map((d) => `"${d.name}"`).join(", ") || "none"}`);
      }
      if (device.lockedAt) fail(`Device "${device.name}" is locked. Unlock it before re-authenticating (the route answers 409).`);
      const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, device.userId)).limit(1);
      targetUserId = device.userId;
      targetEmail = owner?.email ?? "(unknown user)";
      deviceId = device.id;
      deviceName = device.name;
    } else {
      const members = await db
        .select({ id: users.id, email: users.email, role: userRestaurants.role })
        .from(userRestaurants)
        .innerJoin(users, eq(users.id, userRestaurants.userId))
        .where(eq(userRestaurants.restaurantId, restaurant.id))
        .orderBy(asc(userRestaurants.createdAt));
      const member = userEmail ? members.find((m) => m.email === userEmail) : (members.find((m) => m.role === "restaurant_owner") ?? members[0]);
      if (!member) {
        fail(
          userEmail
            ? `${userEmail} is not a member of ${slug} (the route answers 404). Members: ${members.map((m) => m.email).join(", ") || "none"}`
            : `"${slug}" has no members.`,
        );
      }
      targetUserId = member.id;
      targetEmail = member.email;
    }

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + minutes * 60 * 1000);
    await db.insert(staffLoginTokens).values({
      token: hashToken(token),
      userId: targetUserId,
      restaurantId: restaurant.id,
      createdBy: creator.id,
      deviceId,
      expiresAt,
    });

    const link = `platzeo-staff://login?token=${token}`;
    console.log(`Restaurant : ${restaurant.name} (${slug}, ${restaurant.status})`);
    console.log(`Logs in as : ${targetEmail}`);
    console.log(`Device     : ${deviceName ? `${deviceName} (${deviceId}), re-pairing` : "new device (created on first login)"}`);
    console.log(`Valid until: ${expiresAt.toISOString()} (single use)`);
    console.log("");
    console.log(link);
    console.log("");
    console.log("Open it on the running emulator or device:");
    console.log(`  adb shell am start -a android.intent.action.VIEW -d "${link}"`);

    const trialOver = restaurant.pausedReason === "trial_expired";
    if (restaurant.status === "suspended" || trialOver) {
      console.log("");
      console.log(
        `Note: ${slug} is ${restaurant.status === "suspended" ? "suspended" : "past its trial"}. The login itself works, but restaurant endpoints answer 403 afterwards.`,
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
