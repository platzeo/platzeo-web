"use client";

import { createContext, useContext, useEffect, useMemo } from "react";
import { describeVisitor } from "@/lib/error-report/client";
import type { Permission } from "@/lib/permissions/catalogue";
import type { AccessOverview } from "@/lib/permissions/overview";

/**
 * Who is signed in, which restaurant is active and what they may do there.
 * The layouts load it on the server (lib/permissions/overview.ts) and hand it
 * down, so the first render already knows what to show.
 *
 * `can()` only decides what the UI offers. The server checks every request.
 */
type Access = {
  overview: AccessOverview;
  /** Permission in the active restaurant. */
  can: (permission: Permission) => boolean;
  /** Any of several permissions in the active restaurant. */
  canAny: (permissions: readonly Permission[]) => boolean;
  /** Permission above the restaurant (organisation or platform). */
  canAccount: (permission: Permission) => boolean;
};

const AccessContext = createContext<Access | null>(null);

export function AccessProvider({
  overview,
  children,
}: {
  overview: AccessOverview;
  children: React.ReactNode;
}) {
  const value = useMemo<Access>(() => {
    const inRestaurant = new Set<Permission>(overview.permissions);
    const above = new Set<Permission>(overview.accountPermissions);
    return {
      overview,
      can: (p) => inRestaurant.has(p),
      canAny: (list) => list.some((p) => inRestaurant.has(p)),
      canAccount: (p) => above.has(p),
    };
  }, [overview]);
  const restaurantId = overview.restaurant?.id ?? null;
  const role = overview.role ?? overview.user.accountRole;
  useEffect(() => describeVisitor({ restaurantId, role }), [restaurantId, role]);
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess(): Access {
  const ctx = useContext(AccessContext);
  if (!ctx) throw new Error("useAccess must be used within AccessProvider");
  return ctx;
}

/** For components that may also render outside the admin and platform shells. */
export function useOptionalAccess(): Access | null {
  return useContext(AccessContext);
}
