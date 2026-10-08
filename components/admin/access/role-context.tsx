"use client";

import { useEffect, useState } from "react";
import type { AccessOverview } from "@/lib/permissions/overview";
import { ownsSingleRestaurant } from "@/lib/organisation/landing";
import { roleLabel } from "@/lib/permissions/roles";

/** "3 Std. 12 Min.", "12 Min.", "weniger als 1 Min."; null once it is over. */
export function formatRemaining(ms: number): string | null {
  if (ms <= 0) return null;
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "weniger als 1 Min.";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} Min.`;
  return rest === 0 ? `${hours} Std.` : `${hours} Std. ${rest} Min.`;
}

/** Clock time in Berlin, the same on the server and in the browser. */
export function formatUntil(iso: string): string {
  return new Date(iso).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  });
}

/**
 * The time left of a platform entry, updated twice a minute. Before the
 * browser has taken over (and on the server) it is null, so the first render
 * shows the end time instead and both sides agree.
 */
export function useTimeLeft(expiresAt: string | null | undefined): { left: string | null; over: boolean } {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [expiresAt]);
  if (!expiresAt || now === null) return { left: null, over: false };
  const ms = new Date(expiresAt).getTime() - now;
  return { left: formatRemaining(ms), over: ms <= 0 };
}

export type RoleContext = {
  /** The role that applies in the active restaurant, in German. */
  role: string;
  /** How the person got in, when it is not an ordinary membership. */
  detail: string | null;
};

type OverviewPart = Pick<AccessOverview, "via" | "roleLabel" | "customRole" | "entry" | "user"> &
  Partial<Pick<AccessOverview, "accountPermissions" | "restaurants">>;

/**
 * Role and way in for the active restaurant: a membership role, owner rights
 * through the organisation, or a time-limited entry from the platform.
 */
export function describeRoleContext(overview: OverviewPart, timeLeft: string | null): RoleContext {
  const role = overview.roleLabel ?? overview.user.accountRoleLabel;
  const until = overview.entry
    ? timeLeft
      ? `noch ${timeLeft}`
      : `bis ${formatUntil(overview.entry.expiresAt)} Uhr`
    : null;
  switch (overview.via) {
    case "organisation":
      // Whoever signed up owns the organisation of their one restaurant
      // (decision B18). In that restaurant they are simply its owner.
      if (
        overview.accountPermissions &&
        overview.restaurants &&
        ownsSingleRestaurant({
          accountPermissions: overview.accountPermissions,
          restaurants: overview.restaurants,
        })
      ) {
        return { role: roleLabel("restaurant_owner"), detail: null };
      }
      return { role, detail: "Inhaberrechte über Ihre Organisation" };
    case "impersonation":
      return { role, detail: until ? `Zugang über die Plattform, ${until}` : "Zugang über die Plattform" };
    case "support":
      return { role, detail: until ? `Nur lesend, ${until}` : "Nur lesend" };
    default:
      return { role, detail: overview.customRole ? "Eigene Rolle dieses Restaurants" : null };
  }
}

/** `describeRoleContext` with a live countdown for platform entries. */
export function useRoleContext(overview: OverviewPart): RoleContext {
  const { left } = useTimeLeft(overview.entry?.expiresAt);
  return describeRoleContext(overview, left);
}
