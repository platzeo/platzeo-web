import type { Ctx } from "./context";
import { fixedHex, fixedToken, uid } from "./util";
import { STAFF_PASSWORD, orgId, restaurantId, userId } from "./world";
import { createHash } from "crypto";
// Relative imports of modules without imports of their own, like the rest of
// the seed: it runs through tsx outside Next.
import type { Permission, RestaurantPermission } from "../../permissions/catalogue";

/**
 * Roles and permissions in the test world, on top of what world.ts and
 * accounts.ts already seed (one user per built-in role at alte-muehle, the
 * support account, Jonas Weber with different roles in two restaurants, API
 * keys with the two read scopes).
 *
 * Adds:
 *  - a custom role at alte-muehle with one member,
 *  - a second custom role nobody has (the empty state of the roles screen),
 *  - a staff device that is limited to a permission set,
 *  - an API key with a single scope.
 *
 * Pure like the rest of the seed: it only changes ctx.rows and ctx.manifest.
 */

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export const CUSTOM_ROLE_SHIFT_LEAD = uid("custom-role", "alte-muehle", "schichtleitung");
export const CUSTOM_ROLE_UNUSED = uid("custom-role", "alte-muehle", "aushilfe-kasse");

const SHIFT_LEAD: RestaurantPermission[] = [
  "reservations.read",
  "reservations.read_all",
  "reservations.create",
  "reservations.status",
  "reservations.update",
  "reservations.cancel",
  "tables.read",
  "tables.set_status",
  "guests.read",
  "guests.update",
  "events.read",
  "events.signups.read",
  "loyalty.read",
  "loyalty.scan",
  "loyalty.stamp",
  "loyalty.redeem",
  "settings.read",
  "staff.read",
  "devices.read",
  "devices.pair",
];

const SERVICE_PHONE: Permission[] = [
  "reservations.read",
  "reservations.status",
  "tables.read",
  "settings.read",
];

export function seedRoles(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const muehle = restaurantId("alte-muehle");
  const createdAt = clock.at(-40, "10:00");

  // ── Custom roles ────────────────────────────────────────────────
  rows.customRoles.push(
    {
      id: CUSTOM_ROLE_SHIFT_LEAD,
      restaurantId: muehle,
      name: "Schichtleitung",
      description: "Führt den Abendservice: Reservierungen, Gäste, Treuekarten und das Koppeln von Geräten. Keine Einstellungen.",
      permissions: SHIFT_LEAD,
      createdBy: userId("kathrin"),
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: CUSTOM_ROLE_UNUSED,
      restaurantId: muehle,
      name: "Aushilfe Kasse",
      description: "Hilft samstags an der Kasse.",
      permissions: ["reservations.read", "loyalty.scan", "loyalty.stamp", "settings.read"],
      createdBy: userId("kathrin"),
      createdAt,
      updatedAt: createdAt,
    },
  );
  manifest.ids.push(
    { group: "Custom roles", label: "alte-muehle · Schichtleitung (one member)", id: CUSTOM_ROLE_SHIFT_LEAD },
    { group: "Custom roles", label: "alte-muehle · Aushilfe Kasse (no member)", id: CUSTOM_ROLE_UNUSED },
  );

  // ── A member with the custom role ───────────────────────────────
  const shiftLead = userId("muehleShiftLead");
  rows.users.push({
    id: shiftLead,
    orgId: orgId("kette"),
    firstName: "Derya",
    lastName: "Aksoy",
    email: "schichtleitung@alte-muehle.test",
    passwordHash: ctx.staffPasswordHash,
    // The account role means nothing inside a restaurant; the membership
    // below decides.
    role: "viewer",
    emailVerifiedAt: createdAt,
    lastLoginAt: clock.at(-1, "17:05"),
    createdAt,
    updatedAt: createdAt,
  });
  rows.userRestaurants.push({
    userId: shiftLead,
    restaurantId: muehle,
    // Fallback if the custom role is ever deleted.
    role: "viewer",
    customRoleId: CUSTOM_ROLE_SHIFT_LEAD,
    createdAt,
  });
  manifest.users.push({
    id: shiftLead,
    email: "schichtleitung@alte-muehle.test",
    password: STAFF_PASSWORD,
    role: "viewer",
    name: "Derya Aksoy",
    org: "kette",
    memberships: [{ slug: "alte-muehle", role: "viewer" }],
    note: "Custom role \"Schichtleitung\" at alte-muehle (the membership row shows viewer, which is only the fallback). Sees reservations, guests, loyalty and Staff App; no tables setup, no settings, no webhooks.",
  });

  // ── A device limited to a permission set ────────────────────────
  // Paired for the service user of world.ts, if this database has the role.
  const service = rows.users.find((u) => u.email === "aushilfe@alte-muehle.test");
  if (service?.id) {
    const deviceId = uid("staff-device", "muehle-service-phone");
    const firstSeenAt = clock.at(-12, "15:30");
    rows.staffDevices.push({
      id: deviceId,
      userId: service.id,
      restaurantId: muehle,
      fingerprint: `seed-${fixedHex("staff-fingerprint:muehle-service-phone", 16)}`,
      name: "Service-Handy",
      platform: "android",
      appVersion: "1.0.0",
      model: "Pixel 7",
      // Narrower than the service role: no table status, no loyalty.
      permissions: SERVICE_PHONE,
      firstSeenAt,
      lastSeenAt: clock.minutesAgo(50),
      createdAt: firstSeenAt,
    });
    const session = `plz_staff_${fixedToken("staff-session:muehle-service-phone", 32)}`;
    rows.oauthTokens.push({
      id: uid("oauth-token", "staff", "muehle-service-phone"),
      clientId: "staff-app",
      userId: service.id,
      accessToken: sha256(session),
      scope: "staff",
      deviceId,
      expiresAt: clock.inMinutes(365 * 24 * 60),
      lastSeenAt: clock.minutesAgo(50),
      createdAt: firstSeenAt,
    });
    manifest.ids.push({
      group: "Staff devices",
      label: "alte-muehle · Service-Handy",
      id: deviceId,
      note: `Limited to ${SERVICE_PHONE.join(", ")}.`,
    });
    manifest.secrets.push({
      group: "Staff-app sessions (Authorization: Bearer …)",
      label: "alte-muehle · Service-Handy (restricted)",
      value: session,
      note: `Device of the service user, limited to ${SERVICE_PHONE.join(", ")}: it can change reservation status but not table status, and cannot stamp loyalty cards although the role could.`,
    });
  }

  // ── An API key with one scope ───────────────────────────────────
  const plain = `plz_live_${fixedToken("api-key:alte-muehle-profile-only", 24)}`;
  rows.apiKeys.push({
    id: uid("api-key", "alte-muehle-profile-only"),
    userId: userId("kathrin"),
    restaurantId: muehle,
    key: sha256(plain),
    name: "Öffnungszeiten für die Website",
    scopes: ["api.restaurants.read"],
    lastUsedAt: clock.at(-3, "11:00"),
    createdAt: clock.at(-20, "14:00"),
  });
  manifest.secrets.push({
    group: "API keys (header X-API-Key)",
    label: "alte-muehle · Öffnungszeiten für die Website (one scope)",
    value: plain,
    note: "Scope api.restaurants.read only: /api/v1/restaurants and …/info answer 200, …/availability answers 403. Every key answers for its own restaurant only; another slug is a 404.",
  });

  manifest.facts.push(
    {
      group: "Roles and permissions",
      text: "Inside a restaurant the role of the membership counts, not the account role. jonas.weber@wirtshausgruppe.test is manager at weinstube-rebstock and host at alte-muehle; the restaurant switcher in the admin sidebar changes which one applies. The session starts in the oldest membership.",
    },
    {
      group: "Roles and permissions",
      text: "gruppe@wirtshausgruppe.test (organisation owner) has no membership: /admin shows \"Kein Restaurant ausgewählt\" with the three restaurants of the organisation; opening one gives owner rights. admin@platzeo.test and support@platzeo.test enter a restaurant from /platform/restaurants for four hours (support read-only).",
    },
    {
      group: "Roles and permissions",
      text: "The role-by-permission matrix is in .full-pass/reports/permission-matrix.md (generated by web/scripts/permission-matrix.ts).",
    },
  );
}
