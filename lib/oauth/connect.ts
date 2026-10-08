/**
 * Who may connect an application, and for which restaurant.
 *
 * Connecting needs `integrations.oauth.authorize` in the restaurant the grant
 * is for, and the restaurant must not be locked or archived. A person can
 * hold that in several restaurants (an owner with three, an organisation
 * owner without any membership), so the consent page offers every restaurant
 * where it holds instead of taking the one that happens to be active in the
 * admin. A platform entry (impersonation, support) never counts: a grant
 * belongs to the person who gave it and follows their own rights.
 */
import {
  accessToRestaurant,
  listReachableRestaurants,
  resolveActiveRestaurant,
  type RestaurantSummary,
} from "@/lib/permissions/access";
import { sessionIdentity, type AccountUser } from "@/lib/permissions/identity";
import { readSelection } from "@/lib/permissions/selection";
import { tenantGate, tenantLocked } from "@/lib/permissions/tenant";

export const CONNECT_PERMISSION = "integrations.oauth.authorize" as const;

/** The person signed in in this browser, or null. Never a device or a key. */
export async function signedInPerson(): Promise<AccountUser | null> {
  const identity = await sessionIdentity();
  return identity?.kind === "session" ? identity.user : null;
}

export type ConnectRefusal = "no_permission" | "locked" | "closed";

export type ConnectChoices = {
  /** Restaurants the person may connect an application for. */
  allowed: RestaurantSummary[];
  /** Restaurants the person can open but not connect for, and why. */
  refused: { restaurant: RestaurantSummary; reason: ConnectRefusal }[];
  /** The restaurant active in the admin, when it is one of `allowed`. */
  activeId: string | null;
};

export async function connectChoices(user: AccountUser): Promise<ConnectChoices> {
  const reachable = await listReachableRestaurants(user);
  const allowed: RestaurantSummary[] = [];
  const refused: ConnectChoices["refused"] = [];

  for (const { id } of reachable) {
    const access = await accessToRestaurant(user, id);
    if (!access) continue;
    if (!access.permissions.has(CONNECT_PERMISSION)) {
      refused.push({ restaurant: access.restaurant, reason: "no_permission" });
      continue;
    }
    const gate = await tenantGate(access.restaurant, access.via, CONNECT_PERMISSION);
    if (gate) {
      refused.push({ restaurant: access.restaurant, reason: tenantLocked(access.restaurant) ? "locked" : "closed" });
      continue;
    }
    allowed.push(access.restaurant);
  }

  let activeId: string | null = null;
  if (allowed.length > 0) {
    // Only the choice made with the switcher; a platform entry is ignored.
    const selection = await readSelection(user.id);
    const active = await resolveActiveRestaurant(user, { ...selection, entry: null });
    if (active.ok && allowed.some((r) => r.id === active.access.restaurant.id)) {
      activeId = active.access.restaurant.id;
    }
  }
  return { allowed, refused, activeId };
}
