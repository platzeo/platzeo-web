/**
 * Which permission every staff-facing API method needs.
 *
 * This is the declared side of the matrix test (tests/api/permission-matrix
 * .test.ts): the test discovers every route file and exported method under
 * app/api/admin, app/api/platform, app/api/billing and app/api/v1 from the
 * file system, fails when one is missing here, then calls each method as
 * every built-in role and compares allow/deny with this file and roles.ts.
 * The route still has to call authorize() with the same keys; if the two
 * drift apart, the test fails.
 *
 * It also feeds the generated report (.full-pass/reports/permission-matrix.md).
 */
import type { Permission } from "./catalogue";
import { STREAM_PERMISSIONS } from "@/lib/events/catalogue";

export type RouteAccess =
  /** authorize(key) or authorize([keys]): allowed with any of them. */
  | { kind: "permission"; anyOf: readonly Permission[] }
  /** authorize("self"): any signed-in person on their own account. No devices. */
  | { kind: "self" }
  /** Any signed-in person or paired device; the route only describes the caller. */
  | { kind: "identity" }
  /** A paired staff-app device asking about its own session. */
  | { kind: "device" }
  /** No login. The request carries its own credential (token, signature). */
  | { kind: "public" };

/**
 * A request that reaches one branch of a method that decides by its body.
 * The caller needs the gate permission AND every key in `needs`.
 */
export type RouteProbe = {
  label: string;
  body: unknown;
  needs: readonly Permission[];
};

export type RouteEntry = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path as in the file system, e.g. /api/admin/tables/[id]. */
  path: string;
  access: RouteAccess;
  /** Part of the public API: API keys and OAuth tokens, no sessions or devices. */
  api?: boolean;
  probes?: readonly RouteProbe[];
  /** Body for the plain gate call, when an empty object would be destructive. */
  note?: string;
};

type Method = RouteEntry["method"];

function p(
  method: Method | readonly Method[],
  path: string,
  permission: Permission | readonly Permission[],
  probes?: readonly RouteProbe[],
): RouteEntry[] {
  const anyOf = (Array.isArray(permission) ? permission : [permission]) as readonly Permission[];
  return (Array.isArray(method) ? method : [method]).map((m) => ({
    method: m as Method,
    path,
    access: { kind: "permission", anyOf },
    ...(probes ? { probes } : {}),
  }));
}

function other(
  method: Method,
  path: string,
  kind: "self" | "identity" | "device" | "public",
): RouteEntry[] {
  return [{ method, path, access: { kind } }];
}

const A = "/api/admin";
const P = "/api/platform";
const B = "/api/billing";
const V = "/api/v1";

const PLATFORM_OR_ORG = {
  restaurantsRead: ["platform.restaurants.read", "org.restaurants.read"],
  usersRead: ["platform.users.read", "org.users.read"],
  usersManage: ["platform.users.manage", "org.users.manage"],
  setPassword: ["platform.users.set_password", "org.users.set_password"],
  memberships: ["platform.memberships.manage", "org.memberships.manage"],
} as const satisfies Record<string, readonly Permission[]>;

export const ROUTE_MANIFEST: readonly RouteEntry[] = [
  // ── /api/admin ──────────────────────────────────────────────────
  ...p("GET", `${A}/analytics`, "analytics.read"),
  ...p("GET", `${A}/analytics/funnel`, "analytics.read"),
  ...p("GET", `${A}/analytics/loyalty`, "analytics.read"),

  ...p("GET", `${A}/api-keys`, "apikeys.read"),
  ...p("POST", `${A}/api-keys`, "apikeys.manage"),
  ...p("DELETE", `${A}/api-keys/[id]`, "apikeys.manage"),

  ...p("GET", `${A}/audit`, "audit.read"),

  ...p("GET", `${A}/areas`, "tables.read"),
  ...p("POST", `${A}/areas`, "tables.manage"),
  ...p(["PUT", "DELETE"], `${A}/areas/[id]`, "tables.manage"),

  ...p("GET", `${A}/dashboard`, "reservations.read"),

  ...p("GET", `${A}/events`, "events.read"),
  ...p("POST", `${A}/events`, "events.manage"),
  ...p("GET", `${A}/events/[id]`, "events.read"),
  ...p(["PUT", "DELETE"], `${A}/events/[id]`, "events.manage"),
  ...p("POST", `${A}/events/image`, "events.manage"),
  ...p("GET", `${A}/events/[id]/cancel`, "events.signups.read"),
  ...p("POST", `${A}/events/[id]/cancel`, "events.manage"),
  ...p("POST", `${A}/events/check-in`, "events.signups.manage"),
  ...p("GET", `${A}/events/[id]/signups`, "events.signups.read"),
  ...p("POST", `${A}/events/[id]/signups`, "events.signups.manage"),
  ...p(["PUT", "DELETE"], `${A}/events/[id]/signups/[signupId]`, "events.signups.manage"),

  ...p("GET", `${A}/guests`, "guests.read"),
  ...p("GET", `${A}/guests/[id]`, "guests.read"),
  ...p("PUT", `${A}/guests/[id]`, "guests.update"),
  ...p("DELETE", `${A}/guests/[id]`, "guests.delete"),
  ...p("GET", `${A}/guests/[id]/export`, "guests.export"),
  ...p("GET", `${A}/guests/[id]/duplicates`, "guests.manage"),
  ...p("POST", `${A}/guests/[id]/merge`, "guests.manage"),
  ...p("GET", `${A}/export`, "settings.export"),
  ...p("GET", `${A}/export/reservations`, "guests.export"),
  ...p(["GET", "POST"], `${A}/import`, "guests.manage"),
  ...p(["GET", "DELETE"], `${A}/import/[id]`, "guests.manage"),
  ...p("POST", `${A}/import/[id]/check`, "guests.manage", [
    { label: "reservations", body: { kind: "reservations", mapping: [] }, needs: ["reservations.create"] },
  ]),
  ...p("GET", `${A}/import/[id]/problems`, "guests.manage"),
  ...p("POST", `${A}/import/[id]/start`, "guests.manage", [{ label: "reservations", body: {}, needs: ["reservations.create"] }]),
  ...p("POST", `${A}/import/[id]/undo`, "guests.manage", [{ label: "reservations", body: {}, needs: ["reservations.create"] }]),

  ...p("GET", `${A}/loyalty/cards`, "loyalty.read"),
  ...p("POST", `${A}/loyalty/cards`, "loyalty.cards.issue", [
    {
      label: "with an initial balance",
      // Invalid on purpose (no name): the permission is checked first, so a
      // caller without it gets 403 and one with it gets 400. No card is made.
      body: { email: "matrix@example.test", firstName: "", lastName: "", initialStamps: 5 },
      needs: ["loyalty.cards.issue", "loyalty.adjust"],
    },
  ]),
  ...p("GET", `${A}/loyalty/cards/[id]`, "loyalty.read"),
  ...p("PATCH", `${A}/loyalty/cards/[id]`, "loyalty.cards.update"),
  ...p("DELETE", `${A}/loyalty/cards/[id]`, "loyalty.cards.delete"),
  ...p("POST", `${A}/loyalty/cards/[id]/adjust`, ["loyalty.stamp", "loyalty.redeem", "loyalty.adjust"], [
    { label: "stamp", body: { delta: 1, type: "earn" }, needs: ["loyalty.stamp"] },
    { label: "stamp without a type", body: { delta: 1 }, needs: ["loyalty.stamp"] },
    { label: "redeem", body: { delta: -1, type: "redeem" }, needs: ["loyalty.redeem"] },
    { label: "correction", body: { delta: 5, type: "adjust" }, needs: ["loyalty.adjust"] },
    { label: "negative without a type", body: { delta: -1 }, needs: ["loyalty.adjust"] },
  ]),
  ...p("POST", `${A}/loyalty/cards/[id]/redeem`, "loyalty.redeem"),
  ...p("POST", `${A}/loyalty/cards/[id]/resend-email`, "loyalty.cards.update"),
  ...p("GET", `${A}/loyalty/program`, "loyalty.read"),
  ...p("PUT", `${A}/loyalty/program`, "loyalty.manage"),
  ...p("GET", `${A}/loyalty/rewards`, "loyalty.read"),
  ...p("POST", `${A}/loyalty/rewards`, "loyalty.manage"),
  ...p(["PATCH", "DELETE"], `${A}/loyalty/rewards/[id]`, "loyalty.manage"),
  ...p("POST", `${A}/loyalty/scan`, "loyalty.scan"),

  ...other("GET", `${A}/me`, "identity"),
  ...other("POST", `${A}/me/restaurant`, "self"),

  // Support requests: every signed-in person may ask for help. The helpdesk
  // applies the person's own rights to each request (lib/support/tickets.ts).
  ...other("GET", `${A}/support/tickets`, "self"),
  ...other("POST", `${A}/support/tickets`, "self"),
  ...other("GET", `${A}/support/tickets/[id]`, "self"),
  ...other("POST", `${A}/support/tickets/[id]`, "self"),
  ...other("PATCH", `${A}/support/tickets/[id]`, "self"),
  ...other("GET", `${A}/support/tickets/[id]/attachments/[articleId]/[attachmentId]`, "self"),

  ...p("GET", `${A}/reservations`, "reservations.read"),
  ...p("POST", `${A}/reservations`, "reservations.create"),
  ...p("GET", `${A}/reservations/[id]`, "reservations.read"),
  ...p(
    "PATCH",
    `${A}/reservations/[id]`,
    ["reservations.status", "reservations.update", "reservations.cancel"],
    [
      { label: "confirm", body: { status: "confirmed" }, needs: ["reservations.status"] },
      { label: "edit notes", body: { notes: "Matrix" }, needs: ["reservations.update"] },
      { label: "cancel", body: { status: "cancelled" }, needs: ["reservations.cancel"] },
    ],
  ),
  ...p("POST", `${A}/reservations/[id]/change-request`, "reservations.update"),
  ...p("POST", `${A}/reservations/[id]/accept-offer`, "reservations.status"),
  ...p("GET", `${A}/waitlist`, "reservations.read"),
  ...p("DELETE", `${A}/waitlist/[id]`, "reservations.update"),
  ...p("POST", `${A}/waitlist/[id]/offer`, "reservations.create"),
  ...p("DELETE", `${A}/waitlist/[id]/offer`, "reservations.cancel"),
  ...p("GET", `${A}/reservations/[id]/mail`, "reservations.read"),
  ...p("POST", `${A}/reservations/[id]/mail`, "reservations.update"),
  ...p("POST", `${A}/reservation-series`, "reservations.create"),
  ...p("GET", `${A}/reservation-series/[id]`, "reservations.read"),
  ...p("PATCH", `${A}/reservation-series/[id]`, ["reservations.update", "reservations.cancel"], [
    { label: "change", body: { from: "00000000-0000-4000-8000-000000000000", partySize: 2 }, needs: ["reservations.update"] },
    { label: "cancel", body: { from: "00000000-0000-4000-8000-000000000000", status: "cancelled" }, needs: ["reservations.cancel"] },
  ]),
  ...p("GET", `${A}/reservations/summary`, "reservations.read"),
  ...p("GET", `${A}/reservations/upcoming`, "reservations.read"),
  ...p("GET", `${A}/reservations/week`, "reservations.read"),

  ...p("GET", `${A}/resource-bookings`, "resources.bookings.read"),
  ...p("POST", `${A}/resource-bookings`, "resources.bookings.update"),
  ...p("PATCH", `${A}/resource-bookings/[id]`, "resources.bookings.update"),
  ...p("DELETE", `${A}/resource-bookings/[id]`, "resources.bookings.delete"),
  ...p("GET", `${A}/resource-categories`, "resources.read"),
  ...p("POST", `${A}/resource-categories`, "resources.manage"),
  ...p(["PUT", "DELETE"], `${A}/resource-categories/[id]`, "resources.manage"),
  ...p("GET", `${A}/resources`, "resources.read"),
  ...p("POST", `${A}/resources`, "resources.manage"),
  ...p("GET", `${A}/resources/[id]`, "resources.read"),
  ...p("PUT", `${A}/resources/[id]`, ["resources.manage", "floorplan.edit"], [
    { label: "floor position only", body: { posX: 10, posY: 20 }, needs: ["floorplan.edit"] },
    { label: "rename", body: { name: "Matrix" }, needs: ["resources.manage"] },
  ]),
  ...p("DELETE", `${A}/resources/[id]`, "resources.manage"),
  ...p("POST", `${A}/resources/image`, "resources.manage"),
  ...p("GET", `${A}/resources/[id]/hours`, "resources.read"),
  ...p("PUT", `${A}/resources/[id]/hours`, "resources.manage"),

  ...p("GET", `${A}/restaurant`, "settings.read"),
  ...p(
    "PUT",
    `${A}/restaurant`,
    ["settings.profile", "settings.booking_rules", "settings.booking_page", "settings.hours", "floorplan.edit"],
    [
      { label: "profile", body: { description: "Matrix" }, needs: ["settings.profile"] },
      { label: "booking rules", body: { maxAdvanceDays: 60 }, needs: ["settings.booking_rules"] },
      { label: "booking page", body: { footerText: "Matrix" }, needs: ["settings.booking_page"] },
      { label: "federal state", body: { federalState: "HE" }, needs: ["settings.hours"] },
      { label: "floor plan", body: { tablePresets: [] }, needs: ["floorplan.edit"] },
    ],
  ),

  ...p("GET", `${A}/roles`, ["staff.read", "roles.manage"]),
  ...p("POST", `${A}/roles`, "roles.manage"),
  ...p(["PATCH", "DELETE"], `${A}/roles/[id]`, "roles.manage"),
  ...p("POST", `${A}/roles/[id]/copy`, "roles.manage"),

  // First steps of a new restaurant: what is missing, and going live.
  ...p("GET", `${A}/setup`, "settings.read"),
  ...p("POST", `${A}/setup`, "settings.booking_page"),

  ...p("GET", `${A}/shifts`, "settings.read"),
  ...p("PUT", `${A}/shifts`, "settings.hours"),
  ...p("GET", `${A}/settings/notifications`, "settings.read"),
  ...p("PUT", `${A}/settings/notifications`, "settings.profile"),
  ...p("GET", `${A}/custom-domain`, "settings.read"),
  ...p(["PUT", "DELETE"], `${A}/custom-domain`, "settings.booking_page"),
  ...p("POST", `${A}/custom-domain/check`, "settings.booking_page"),
  ...p("GET", `${A}/settings/guest-texts`, "settings.read"),
  ...p("PUT", `${A}/settings/guest-texts`, "settings.profile"),
  ...p("POST", `${A}/settings/guest-texts/preview`, "settings.profile"),
  ...p("GET", `${A}/settings/reviews`, "settings.read"),
  ...p("PUT", `${A}/settings/reviews`, "settings.profile"),
  ...p("GET", `${A}/settings/sms`, "settings.read"),
  ...p("PUT", `${A}/settings/sms`, "settings.profile"),
  // A picture of the entry in the directory.
  ...p("POST", `${A}/directory/image`, "settings.booking_page"),
  // Closed days and days with hours of their own, next to the weekly hours.
  ...p("GET", `${A}/shifts/closures`, "settings.read"),
  ...p(["POST", "PUT", "DELETE"], `${A}/shifts/closures`, "settings.hours"),

  ...p("GET", `${A}/staff-app/devices`, "devices.read"),
  ...p(["PATCH", "DELETE"], `${A}/staff-app/devices/[id]`, "devices.manage"),
  ...p("GET", `${A}/staff-app/devices/[id]/sessions`, "devices.read"),
  ...p("DELETE", `${A}/staff-app/devices/[id]/sessions`, "devices.manage"),
  ...other("POST", `${A}/staff-app/exchange`, "public"),
  ...p("POST", `${A}/staff-app/generate`, "devices.pair"),
  ...other("GET", `${A}/staff-app/session`, "device"),
  // "Abmelden" in the app: the device ends its own session.
  ...other("DELETE", `${A}/staff-app/session`, "device"),
  // Push token and notification preferences of the calling device.
  ...other("GET", `${A}/staff-app/push/token`, "device"),
  ...other("PUT", `${A}/staff-app/push/token`, "device"),
  ...other("DELETE", `${A}/staff-app/push/token`, "device"),
  ...other("GET", `${A}/staff-app/push/preferences`, "device"),
  ...other("PATCH", `${A}/staff-app/push/preferences`, "device"),
  ...p("GET", `${A}/staff-app/team`, "staff.read"),

  // Event stream: open to whoever may read at least one topic it carries.
  ...p("GET", `${A}/stream`, STREAM_PERMISSIONS),

  ...p("GET", `${A}/tables`, "tables.read"),
  ...p("POST", `${A}/tables`, "tables.manage"),
  ...p("POST", `${A}/tables/several`, "tables.manage"),
  ...p("PUT", `${A}/tables/[id]`, ["tables.set_status", "tables.manage", "floorplan.edit"], [
    { label: "status only", body: { status: "free" }, needs: ["tables.set_status"] },
    { label: "floor position only", body: { posX: 10, posY: 20 }, needs: ["floorplan.edit"] },
    { label: "rename", body: { name: "Matrix" }, needs: ["tables.manage"] },
  ]),
  ...p("DELETE", `${A}/tables/[id]`, "tables.manage"),
  ...p("GET", `${A}/tables/availability`, "tables.read"),
  ...p("GET", `${A}/tags`, "tables.read"),
  ...p("POST", `${A}/tags`, "tables.manage"),
  ...p(["PUT", "DELETE"], `${A}/tags/[id]`, "tables.manage"),

  ...p("GET", `${A}/team`, "staff.read"),
  ...p("POST", `${A}/team`, "staff.manage"),
  ...p(["PATCH", "DELETE"], `${A}/team/[userId]`, "staff.manage"),
  ...p("POST", `${A}/team/[userId]/resend-invite`, "staff.manage"),
  ...p("DELETE", `${A}/team/invitations/[id]`, "staff.manage"),
  ...p("POST", `${A}/team/invitations/[id]/resend`, "staff.manage"),

  ...p(["POST", "DELETE"], `${A}/upload`, "settings.booking_page"),

  ...p("GET", `${A}/webhooks`, "webhooks.read"),
  ...p("POST", `${A}/webhooks`, "webhooks.manage"),
  ...p("GET", `${A}/webhooks/[id]`, "webhooks.read"),
  ...p(["PATCH", "DELETE"], `${A}/webhooks/[id]`, "webhooks.manage"),
  ...p("GET", `${A}/webhooks/[id]/deliveries`, "webhooks.read"),
  ...p("POST", `${A}/webhooks/[id]/deliveries/[deliveryId]/resend`, "webhooks.manage"),
  ...p("POST", `${A}/webhooks/[id]/rotate-secret`, "webhooks.manage"),
  ...p("POST", `${A}/webhooks/[id]/test`, "webhooks.manage"),
  ...p("GET", `${A}/webhooks/events`, "webhooks.read"),
  // OAuth grants of the restaurant ("Verbundene Anwendungen").
  ...p("GET", `${A}/connections`, ["reservations.read", "webhooks.read", "apikeys.read", "integrations.oauth.authorize", "settings.booking_page"]),
  ...p(["GET", "PUT", "POST", "DELETE"], `${A}/connections/calendar`, "reservations.read"),
  ...p("GET", `${A}/connections/channels`, "webhooks.read"),
  ...p("POST", `${A}/connections/channels`, "webhooks.manage"),
  ...p(["PATCH", "DELETE"], `${A}/connections/channels/[id]`, "webhooks.manage"),
  ...p(["POST", "PUT", "DELETE"], `${A}/connections/services/[kind]`, "webhooks.manage"),
  ...p("GET", `${A}/connected-apps`, "integrations.oauth.authorize"),
  ...p("DELETE", `${A}/connected-apps/[id]`, "integrations.oauth.authorize"),

  // ── /api/platform ───────────────────────────────────────────────
  ...p("GET", `${P}/audit`, "platform.audit.read"),

  ...p("GET", `${P}/billing`, "platform.billing.read"),
  ...p("POST", `${P}/billing/replay`, "platform.billing.manage"),

  ...p("GET", `${P}/documentation`, "platform.docs.read"),
  ...p("GET", `${P}/documentation/articles`, "platform.docs.read"),
  ...p("POST", `${P}/documentation/articles`, "platform.docs.manage"),
  ...p("GET", `${P}/documentation/articles/[id]`, "platform.docs.read"),
  ...p(["PUT", "DELETE"], `${P}/documentation/articles/[id]`, "platform.docs.manage"),
  ...p("GET", `${P}/documentation/categories`, "platform.docs.read"),
  ...p("POST", `${P}/documentation/categories`, "platform.docs.manage"),
  ...p(["PUT", "DELETE"], `${P}/documentation/categories/[id]`, "platform.docs.manage"),

  ...p("POST", `${P}/impersonate`, [
    "platform.impersonate",
    "platform.support.enter",
    "org.restaurants.enter",
  ]),
  ...p("POST", `${P}/impersonate/clear`, [
    "platform.impersonate",
    "platform.support.enter",
    "org.restaurants.enter",
  ]),

  ...p("GET", `${P}/invitations`, PLATFORM_OR_ORG.usersRead),
  ...p("DELETE", `${P}/invitations/[id]`, PLATFORM_OR_ORG.usersManage),
  ...p("POST", `${P}/invitations/[id]/resend`, PLATFORM_OR_ORG.usersManage),

  ...p("GET", `${P}/my-organisation`, "org.read"),
  ...p("POST", `${P}/my-organisation/restaurants`, "org.restaurants.create"),
  ...p(["GET", "PUT"], `${P}/my-organisation/two-factor`, "org.users.manage"),
  ...p("GET", `${P}/organisations`, ["platform.organisations.read", "org.read"]),
  ...p("POST", `${P}/organisations`, "platform.organisations.manage"),
  ...p(["PUT", "DELETE"], `${P}/organisations/[id]`, "platform.organisations.manage"),
  ...p("GET", `${P}/organisations/[id]/billing`, "platform.billing.read"),
  ...p("PATCH", `${P}/organisations/[id]/billing`, "platform.billing.manage"),
  ...p("POST", `${P}/organisations/[id]/billing/replay`, "platform.billing.manage"),

  ...p("GET", `${P}/overview`, "platform.billing.read"),

  ...p("GET", `${P}/restaurants`, PLATFORM_OR_ORG.restaurantsRead),
  ...p("POST", `${P}/restaurants`, "platform.restaurants.create"),
  ...p("GET", `${P}/restaurants/[id]`, PLATFORM_OR_ORG.restaurantsRead),
  ...p("PUT", `${P}/restaurants/[id]`, "platform.restaurants.manage"),
  ...p("PATCH", `${P}/restaurants/[id]/status`, "platform.restaurants.suspend"),
  ...p(["GET", "POST"], `${P}/restaurants/[id]/archive`, ["org.restaurants.create", "platform.restaurants.manage"]),
  ...p("DELETE", `${P}/restaurants/[id]/custom-domain`, ["org.restaurants.create", "platform.restaurants.manage"]),
  ...p("POST", `${P}/restaurants/[id]/restore`, ["org.restaurants.create", "platform.restaurants.manage"]),
  ...p("GET", `${P}/restaurants/[id]/roles`, PLATFORM_OR_ORG.usersRead),
  ...p("GET", `${P}/restaurants/[id]/users`, PLATFORM_OR_ORG.usersRead),

  ...other("GET", `${P}/settings`, "self"),
  ...other("PUT", `${P}/settings`, "self"),
  ...other("POST", `${P}/settings/email-change`, "self"),
  ...other("DELETE", `${P}/settings/email-change`, "self"),
  ...other("POST", `${P}/settings/password`, "self"),
  ...other("GET", `${P}/settings/two-factor`, "self"),
  ...other("POST", `${P}/settings/two-factor`, "self"),
  ...other("PUT", `${P}/settings/two-factor`, "self"),
  ...other("DELETE", `${P}/settings/two-factor`, "self"),
  ...other("POST", `${P}/settings/two-factor/backup-codes`, "self"),

  ...p("GET", `${P}/users`, PLATFORM_OR_ORG.usersRead),
  ...p("POST", `${P}/users/invite`, PLATFORM_OR_ORG.usersManage),
  ...p("GET", `${P}/users/[id]`, PLATFORM_OR_ORG.usersRead),
  ...p(["PUT", "DELETE"], `${P}/users/[id]`, PLATFORM_OR_ORG.usersManage),
  ...p("DELETE", `${P}/users/[id]/email`, PLATFORM_OR_ORG.usersManage),
  ...p("PUT", `${P}/users/[id]/password`, PLATFORM_OR_ORG.setPassword),
  ...p("POST", `${P}/users/[id]/resend-invite`, PLATFORM_OR_ORG.usersManage),
  ...p("POST", `${P}/users/[id]/reset-password`, PLATFORM_OR_ORG.usersManage),
  ...p("POST", `${P}/users/[id]/reset-two-factor`, "platform.users.manage"),
  ...p("GET", `${P}/users/[id]/restaurants`, PLATFORM_OR_ORG.usersRead),
  ...p("POST", `${P}/users/[id]/restaurants`, PLATFORM_OR_ORG.memberships),
  ...p(["PATCH", "DELETE"], `${P}/users/[id]/restaurants/[restaurantId]`, PLATFORM_OR_ORG.memberships),

  // ── Payments by guests ──────────────────────────────────────────
  ...p(["GET", "POST", "PUT", "DELETE"], `${P}/my-organisation/payments`, "org.payments.manage"),
  ...p("GET", "/api/admin/payments", "payments.read"),
  ...p("GET", "/api/admin/payments/export", "payments.read"),
  ...p("GET", "/api/admin/payments/[id]", ["reservations.read", "events.signups.read", "resources.bookings.read", "vouchers.read"]),
  ...p("GET", "/api/admin/reservations/[id]/payment", "reservations.read"),
  ...p("POST", "/api/admin/reservations/[id]/payment", "reservations.status"),
  ...p("POST", "/api/admin/payments/[id]/collect", "payments.manage"),
  ...p("POST", "/api/admin/payments/[id]/refund", "payments.manage"),

  // ── Gift vouchers ───────────────────────────────────────────────
  ...p("POST", `${A}/vouchers`, "vouchers.sell"),
  ...p("POST", `${A}/vouchers/search`, "vouchers.read"),
  ...p("POST", `${A}/vouchers/lookup`, "vouchers.redeem"),
  ...p(["POST", "DELETE"], `${A}/vouchers/redeem`, "vouchers.redeem"),
  ...p("GET", `${A}/vouchers/books`, "vouchers.manage"),
  ...p("GET", `${A}/vouchers/export`, "vouchers.manage"),
  ...p("GET", `${A}/vouchers/[id]`, "vouchers.read"),
  ...p("GET", `${A}/vouchers/[id]/pdf`, "vouchers.sell"),
  ...p("POST", `${A}/vouchers/[id]/send`, "vouchers.sell"),
  ...p("POST", `${A}/vouchers/[id]/pay-out`, "vouchers.manage"),
  ...p("POST", `${A}/vouchers/[id]/forget`, "vouchers.manage"),
  ...p("POST", `${A}/vouchers/[id]/withdrawal-done`, "vouchers.manage"),
  ...p("GET", `${A}/settings/vouchers`, "vouchers.read"),
  ...p("PUT", `${A}/settings/vouchers`, "vouchers.manage"),

  // ── /api/billing (routes owned by the billing work) ─────────────
  ...p("POST", `${B}/addon`, "billing.manage"),
  ...p("POST", `${B}/cancel`, "billing.manage"),
  ...p("POST", `${B}/checkout`, "billing.manage"),
  ...p("GET", `${B}/invoices`, "billing.read"),
  ...p("POST", `${B}/pack`, "billing.manage"),
  ...p("POST", `${B}/sms-pack`, "billing.manage"),
  ...p(["POST", "PUT"], `${B}/plan`, "billing.manage"),
  ...p("POST", `${B}/plan/preview`, "billing.manage"),
  ...p("POST", `${B}/portal`, "billing.manage"),
  ...p("POST", `${B}/reactivate`, "billing.manage"),
  // Every member sees whether booking is paused; amounts need billing.read.
  ...p("GET", `${B}/status`, "settings.read"),
  ...p("POST", `${B}/sync`, "billing.manage"),
  ...other("POST", `${B}/webhook`, "public"),

  // ── /api/v1 (API keys and OAuth tokens) ─────────────────────────
  ...p("GET", `${V}/reservations`, "api.reservations.read").map((e) => ({ ...e, api: true })),
  ...p("POST", `${V}/reservations`, "api.reservations.write").map((e) => ({ ...e, api: true })),
  ...p("GET", `${V}/reservations/[id]`, "api.reservations.read").map((e) => ({ ...e, api: true })),
  ...p("PATCH", `${V}/reservations/[id]`, "api.reservations.write").map((e) => ({ ...e, api: true })),
  ...p("POST", `${V}/reservations/[id]/cancel`, "api.reservations.write").map((e) => ({ ...e, api: true })),
  ...p("GET", `${V}/guests`, "api.guests.read").map((e) => ({ ...e, api: true })),
  ...p("GET", `${V}/guests/[id]`, "api.guests.read").map((e) => ({ ...e, api: true })),
  ...p(["GET", "POST"], `${V}/webhooks`, "api.webhooks.manage").map((e) => ({ ...e, api: true })),
  ...p("DELETE", `${V}/webhooks/[id]`, "api.webhooks.manage").map((e) => ({ ...e, api: true })),
  ...other("GET", `${V}/openapi.json`, "public"),
  ...p("GET", `${V}/restaurants`, "api.restaurants.read").map((e) => ({ ...e, api: true })),
  ...p("GET", `${V}/restaurant/[slug]/info`, "api.restaurants.read").map((e) => ({ ...e, api: true })),
  ...p("GET", `${V}/restaurant/[slug]/availability`, "api.availability.read").map((e) => ({
    ...e,
    api: true,
  })),
];

export function manifestKey(method: string, path: string): string {
  return `${method} ${path}`;
}

export const ROUTE_MANIFEST_INDEX: ReadonlyMap<string, RouteEntry> = new Map(
  ROUTE_MANIFEST.map((e) => [manifestKey(e.method, e.path), e]),
);
