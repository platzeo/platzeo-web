/**
 * Who did it: turns whatever a mutation point has at hand into the actor an
 * audit entry stores. The display name is frozen here, at write time.
 */
import type {
  AccountContext,
  ApiContext,
  PlatformContext,
  RestaurantContext,
} from "@/lib/permissions/authorize";
import type { ActorKind } from "./catalogue";

type Person = { id: string; firstName?: string | null; lastName?: string | null; email?: string | null };

/**
 * What a mutation point passes as "by":
 *  - the context authorize() returned (a session, a device, an API key, an
 *    OAuth grant, a platform account),
 *  - `{ guest }` for a guest acting on a public page or through a manage link,
 *  - `{ system }` for Stripe webhooks, cron jobs and automatic rules,
 *  - `{ user }` for a person known by other means (the sign-in itself),
 *  - `{ unknown: true }` when nobody is identified (a failed sign-in).
 */
export type EventBy =
  | RestaurantContext
  | ApiContext
  | PlatformContext
  | AccountContext
  | { guest: { id?: string | null; firstName?: string | null; lastName?: string | null } | null }
  | { system: "stripe" | "cron" | "system" | "platzeo" }
  | { user: Person; via?: string | null }
  | { unknown: true };

export type ResolvedActor = {
  kind: ActorKind;
  id: string | null;
  userId: string | null;
  name: string;
  via: string | null;
  /** The staff device that acted, for "do not notify the device that caused it". */
  deviceId: string | null;
  /** Filled from the context when the event does not name them itself. */
  restaurantId: string | null;
  organisationId: string | null;
};

const SYSTEM_NAMES: Record<string, string> = {
  stripe: "Stripe",
  cron: "Automatisch (Zeitplan)",
  system: "System",
  // What the restaurant switched on for itself: marking no-shows, a series that goes on.
  platzeo: "Platzeo",
};

export function personName(person: Person | null | undefined): string {
  if (!person) return "Unbekannt";
  const name = `${person.firstName ?? ""} ${person.lastName ?? ""}`.trim();
  return name || person.email || "Unbekannt";
}

function isContext(
  by: EventBy,
): by is RestaurantContext | ApiContext | PlatformContext | AccountContext {
  return "actor" in by && "permissions" in by;
}

export function resolveActor(by: EventBy): ResolvedActor {
  const none = { deviceId: null, restaurantId: null, organisationId: null };

  if (isContext(by)) {
    const restaurantId = "restaurantId" in by ? by.restaurantId : null;
    const organisationId = "organisationId" in by ? by.organisationId : null;
    const via = "via" in by ? by.via : "orgId" in by ? (by.orgId ? "organisation" : "platform") : null;
    const user = by.user;

    if (by.actor.kind === "device") {
      const device = "device" in by ? by.device : null;
      const deviceName = device?.name?.trim() || "Gerät";
      return {
        kind: "device",
        id: by.actor.deviceId,
        userId: user?.id ?? null,
        name: user ? `${deviceName} (${personName(user)})` : deviceName,
        via: "membership",
        deviceId: by.actor.deviceId,
        restaurantId,
        organisationId,
      };
    }
    if (by.actor.kind === "api_key") {
      return {
        kind: "api_key",
        id: by.actor.apiKeyId,
        userId: user?.id ?? null,
        name: "API-Schlüssel",
        via: "api_key",
        deviceId: null,
        restaurantId,
        organisationId,
      };
    }
    if (by.actor.kind === "oauth") {
      return {
        kind: "oauth",
        id: by.actor.clientId,
        userId: user?.id ?? null,
        name: user
          ? `${by.actor.clientName ?? by.actor.clientId ?? "Anwendung"} (${personName(user)})`
          : (by.actor.clientName ?? "Anwendung"),
        via: via === "membership" ? null : via,
        deviceId: null,
        restaurantId,
        organisationId,
      };
    }
    return {
      kind: "user",
      id: user?.id ?? null,
      userId: user?.id ?? null,
      name: personName(user),
      // Plain membership is the normal case and is not stored.
      via: via === "membership" ? null : via,
      deviceId: null,
      restaurantId,
      organisationId,
    };
  }

  if ("guest" in by) {
    const g = by.guest;
    const first = (g?.firstName ?? "").trim();
    const last = (g?.lastName ?? "").trim();
    // The same short form the entries use for guests: "A. Müller".
    const name = last ? (first ? `${first.charAt(0).toUpperCase()}. ${last}` : last) : first || "Gast";
    return { kind: "guest", id: g?.id ?? null, userId: null, name, via: null, ...none };
  }
  if ("system" in by) {
    return {
      kind: "system",
      id: by.system,
      userId: null,
      name: SYSTEM_NAMES[by.system] ?? "System",
      via: null,
      ...none,
    };
  }
  if ("user" in by) {
    return {
      kind: "user",
      id: by.user.id,
      userId: by.user.id,
      name: personName(by.user),
      via: by.via ?? null,
      ...none,
    };
  }
  return { kind: "unknown", id: null, userId: null, name: "Unbekannt", via: null, ...none };
}
