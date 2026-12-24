/**
 * authorize(): the one access check every API route calls first.
 *
 *   const ctx = await authorize("tables.manage");
 *   if (ctx instanceof Response) return ctx;
 *   // ctx.restaurantId, ctx.user, ctx.can("…")
 *
 * It resolves who is calling, which restaurant is active for them, which
 * permissions they hold there, and whether the tenant's state allows the
 * action. It answers 401 without an identity and 403 without the permission.
 * It runs before any validation, so a caller without the permission learns
 * nothing about ids or bodies.
 *
 * Three kinds of call:
 *
 *  - Restaurant scope: `authorize("reservations.read")`. Returns a
 *    RestaurantContext. An array means "any of"; the route then decides per
 *    branch with `await ctx.require("…")`.
 *    With `{ api: true }` the route is part of the public API and accepts API
 *    keys and OAuth tokens instead of sessions and devices.
 *    Inside a tool call of the MCP server the caller is the MCP token
 *    (lib/mcp/context.ts) and nobody else, for routes without `api` too.
 *  - Above the restaurant: `authorize(["platform.users.read", "org.users.read"])`.
 *    Returns a PlatformContext whose `orgId` is null for platform-wide reach
 *    or the caller's organisation, which every query must then filter by.
 *  - `authorize("self")`: any signed-in person acting on their own account.
 *    Devices are refused.
 *
 * A browser session whose account must set up the two-factor login first
 * (lib/permissions/identity.ts) gets 403 TWO_FACTOR_SETUP_REQUIRED from all
 * three. Only the routes of the setup itself let it in, with
 * `authorize("self", { duringTwoFactorSetup: true })`.
 *
 * Routes must not compare role names. If a route needs a finer decision than
 * one permission, it asks `ctx.can()`.
 */
import { checkRateLimit } from "@/lib/api-rate-limit";
import { apiError } from "@/lib/api-errors";
import { mcpCaller } from "@/lib/mcp/context";
import {
  PERMISSIONS,
  type OrganisationPermission,
  type Permission,
  type PlatformPermission,
  type RestaurantPermission,
} from "./catalogue";
import {
  accountPermissions,
  resolveActiveRestaurant,
  resolveBoundAccess,
  type AccessVia,
  type RestaurantAccess,
  type RestaurantSummary,
} from "./access";
import {
  checkSession,
  resolveIdentity,
  twoFactorSetupDue,
  type AccountUser,
  type ActorKind,
  type Identity,
} from "./identity";
import { readSelection } from "./selection";
import { tenantGate } from "./tenant";

export type Actor = {
  kind: ActorKind;
  /** The person, or for an API key its creator if the account still exists. */
  userId: string | null;
  deviceId: string | null;
  apiKeyId: string | null;
  /** OAuth client, for OAuth tokens. */
  clientId: string | null;
  /** Its registered name, for the activity log. */
  clientName?: string | null;
};

type ContextBase = {
  actor: Actor;
  permissions: ReadonlySet<Permission>;
  can(permission: Permission): boolean;
};

export type RestaurantContext = ContextBase & {
  user: AccountUser;
  restaurantId: string;
  restaurant: RestaurantSummary;
  /** Organisation the restaurant belongs to. */
  organisationId: string | null;
  /** Built-in role that applies, or "custom". A label, not for decisions. */
  role: string;
  customRole: { id: string; name: string } | null;
  via: AccessVia;
  device: { id: string; name: string; tokenExpiresAt: Date } | null;
  /**
   * For routes that were entered with "any of": checks one permission and the
   * tenant state for it. Returns the 403 to send, or null to go on.
   */
  require(permission: RestaurantPermission): Promise<Response | null>;
};

/** Context of a public API call: no person may be attached to an API key. */
export type ApiContext = Omit<RestaurantContext, "user" | "device"> & {
  user: AccountUser | null;
};

export type PlatformContext = ContextBase & {
  user: AccountUser;
  /**
   * null: platform-wide reach. Otherwise the caller's organisation; every
   * query in the route MUST be limited to it.
   */
  orgId: string | null;
};

export type AccountContext = ContextBase & {
  user: AccountUser;
};

type OneOrMany<P> = P | readonly P[];
type AbovePermission = OrganisationPermission | PlatformPermission;

// ── Responses ─────────────────────────────────────────────────────

export function unauthenticated(): Response {
  return Response.json({ error: "Nicht angemeldet", code: "UNAUTHENTICATED" }, { status: 401 });
}

/** The answer to a person or device without an identity: sign in, or finish the two-factor setup. */
async function noIdentity(): Promise<Response> {
  return (await twoFactorSetupDue()) ? apiError("TWO_FACTOR_SETUP_REQUIRED") : unauthenticated();
}

export function forbidden(permission?: Permission | readonly Permission[]): Response {
  return Response.json(
    {
      error: "Dafür fehlt Ihnen die Berechtigung.",
      code: "FORBIDDEN",
      ...(permission ? { permission } : {}),
    },
    { status: 403 },
  );
}

/**
 * For ids that do not exist in the caller's restaurant. An id of another
 * tenant gets exactly this answer too, so it cannot be told apart.
 */
export function notFound(message = "Nicht gefunden"): Response {
  return Response.json({ error: message, code: "NOT_FOUND" }, { status: 404 });
}

function noRestaurant(reason: "none" | "lost"): Response {
  return Response.json(
    {
      error:
        reason === "lost"
          ? "Das gewählte Restaurant ist für Sie nicht mehr verfügbar. Bitte wählen Sie ein Restaurant."
          : "Kein Restaurant ausgewählt",
      code: "NO_RESTAURANT",
    },
    { status: 403 },
  );
}

// ── Internals ─────────────────────────────────────────────────────

function actorOf(identity: Identity): Actor {
  return {
    kind: identity.kind,
    userId: identity.user?.id ?? null,
    deviceId: identity.kind === "device" ? identity.deviceId : null,
    apiKeyId: identity.kind === "api_key" ? identity.apiKeyId : null,
    clientId: identity.kind === "oauth" ? identity.clientId : null,
    clientName: identity.kind === "oauth" ? identity.clientName : null,
  };
}

function asList<P>(value: OneOrMany<P>): readonly P[] {
  return (Array.isArray(value) ? value : [value]) as readonly P[];
}

const PEOPLE: readonly ActorKind[] = ["session", "device"];
const MACHINES: readonly ActorKind[] = ["api_key", "oauth"];

async function apiRateLimit(identity: Identity): Promise<Response | null> {
  const key =
    identity.kind === "api_key" ? `api_v1:key:${identity.apiKeyId}` : `api_v1:user:${identity.user?.id}`;
  const result = await checkRateLimit(key, 100, 60_000);
  if (result.allowed) return null;
  return Response.json(
    { error: "Zu viele Anfragen. Bitte versuchen Sie es in Kürze erneut.", code: "RATE_LIMITED" },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))),
        "X-RateLimit-Remaining": String(result.remaining),
      },
    },
  );
}

/** Restaurant access of any identity, or the response that refuses it. */
async function restaurantAccessOf(identity: Identity): Promise<RestaurantAccess | Response> {
  if (identity.kind === "session") {
    const selection = await readSelection(identity.user.id);
    const resolved = await resolveActiveRestaurant(identity.user, selection);
    return resolved.ok ? resolved.access : noRestaurant(resolved.reason);
  }
  const access = await resolveBoundAccess(identity);
  if (access) return access;
  // A device whose person left the restaurant, a token whose restaurant is
  // gone: the credential no longer stands for anything.
  return unauthenticated();
}

async function authorizeRestaurant(
  wanted: readonly RestaurantPermission[],
  api: boolean,
): Promise<RestaurantContext | ApiContext | Response> {
  // In a tool call of the MCP server the token checked there is the caller,
  // whatever else the request carries.
  const identity = mcpCaller() ?? (await resolveIdentity(api ? MACHINES : PEOPLE));
  if (!identity) return api ? unauthenticated() : noIdentity();

  if (api) {
    const limited = await apiRateLimit(identity);
    if (limited) return limited;
  }

  const access = await restaurantAccessOf(identity);
  if (access instanceof Response) return access;

  const held = wanted.filter((p) => access.permissions.has(p));
  if (held.length === 0) return forbidden(wanted.length === 1 ? wanted[0] : wanted);

  // Tenant state: with one permission the answer is final. With "any of" the
  // route calls require() for the branch it takes; here it is enough that at
  // least one held permission is open.
  let gate: Response | null = null;
  for (const p of held) {
    gate = await tenantGate(access.restaurant, access.via, p, access.permissions);
    if (!gate) break;
  }
  if (gate) return gate;

  const permissions: ReadonlySet<Permission> = access.permissions;
  const base = {
    actor: actorOf(identity),
    permissions,
    can: (p: Permission) => permissions.has(p),
    restaurantId: access.restaurant.id,
    restaurant: access.restaurant,
    organisationId: access.restaurant.orgId,
    role: access.role,
    customRole: access.customRole,
    via: access.via,
    require: async (p: RestaurantPermission) => {
      if (!permissions.has(p)) return forbidden(p);
      return tenantGate(access.restaurant, access.via, p, permissions);
    },
  };

  if (api) {
    return { ...base, user: identity.user } satisfies ApiContext;
  }
  return {
    ...base,
    user: identity.user!,
    device:
      identity.kind === "device"
        ? {
            id: identity.deviceId,
            name: identity.deviceName,
            tokenExpiresAt: identity.tokenExpiresAt,
          }
        : null,
  } satisfies RestaurantContext;
}

async function authorizeAbove(
  wanted: readonly AbovePermission[],
): Promise<PlatformContext | Response> {
  // Nothing above the restaurant is open to an OAuth token.
  if (mcpCaller()) return forbidden(wanted.length === 1 ? wanted[0] : wanted);
  const identity = await resolveIdentity(PEOPLE);
  if (!identity) return noIdentity();
  // Nothing above the restaurant is ever open to a device (R8).
  if (identity.kind !== "session") return forbidden(wanted.length === 1 ? wanted[0] : wanted);

  const permissions: ReadonlySet<Permission> = accountPermissions(identity.user);
  const held = wanted.filter((p) => permissions.has(p));
  if (held.length === 0) return forbidden(wanted.length === 1 ? wanted[0] : wanted);

  // A platform permission reaches everything; an organisation permission
  // only the caller's own organisation.
  const platformWide = held.some((p) => PERMISSIONS[p].scope === "platform");
  return {
    actor: actorOf(identity),
    user: identity.user,
    orgId: platformWide ? null : identity.user.orgId,
    permissions,
    can: (p: Permission) => permissions.has(p),
  };
}

async function authorizeSelf(duringTwoFactorSetup: boolean): Promise<AccountContext | Response> {
  if (mcpCaller()) return forbidden();
  let identity = await resolveIdentity(PEOPLE);
  if (!identity && duringTwoFactorSetup && (await twoFactorSetupDue())) {
    const session = await checkSession();
    if (session.state !== "none") identity = { kind: "session", user: session.user };
  }
  if (!identity) return noIdentity();
  // Account changes are never open to a device (R8).
  if (identity.kind !== "session") return forbidden();
  const permissions: ReadonlySet<Permission> = accountPermissions(identity.user);
  return {
    actor: actorOf(identity),
    user: identity.user,
    permissions,
    can: (p: Permission) => permissions.has(p),
  };
}

// ── The helper ────────────────────────────────────────────────────

export function authorize(
  permission: "self",
  options?: { duringTwoFactorSetup?: boolean },
): Promise<AccountContext | Response>;
export function authorize(
  permission: OneOrMany<RestaurantPermission>,
  options: { api: true },
): Promise<ApiContext | Response>;
export function authorize(
  permission: OneOrMany<RestaurantPermission>,
  options?: { api?: false },
): Promise<RestaurantContext | Response>;
export function authorize(
  permission: OneOrMany<AbovePermission>,
): Promise<PlatformContext | Response>;
export async function authorize(
  permission: "self" | OneOrMany<Permission>,
  options: { api?: boolean; duringTwoFactorSetup?: boolean } = {},
): Promise<RestaurantContext | ApiContext | PlatformContext | AccountContext | Response> {
  if (permission === "self") return authorizeSelf(options.duringTwoFactorSetup === true);

  const wanted = asList(permission);
  if (wanted.length === 0) return forbidden();

  const scopes = new Set(wanted.map((p) => PERMISSIONS[p]?.scope));
  if (scopes.has(undefined as never)) {
    // An unknown key is a programming error; fail closed.
    return forbidden();
  }
  const restaurantScoped = scopes.has("restaurant");
  if (restaurantScoped && scopes.size > 1) {
    // Mixing restaurant keys with keys above the restaurant has no meaning:
    // the two resolve against different things. Fail closed.
    return forbidden();
  }
  if (restaurantScoped) {
    return authorizeRestaurant(wanted as readonly RestaurantPermission[], options.api === true);
  }
  return authorizeAbove(wanted as readonly AbovePermission[]);
}
