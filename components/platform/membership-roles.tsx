"use client";

import { useEffect, useState } from "react";
import { BUILT_IN_ROLES, MEMBERSHIP_ROLES } from "@/lib/permissions/roles";
import { platformRequest } from "./format";

/**
 * The role somebody has inside one restaurant, for the platform's user
 * pages: every built-in restaurant role with its German name, and the custom
 * roles of that restaurant. This is the role that decides what the person
 * may do there; the role of the account above the restaurants is a different
 * thing and is edited elsewhere (lib/platform/account-roles.ts).
 */

export type RestaurantRoles = {
  roles: { key: string; label: string; description: string }[];
  customRoles: { id: string; name: string; description?: string }[];
};

/** The built-in roles, known without asking; custom roles come from the server. */
export const BUILT_IN_MEMBERSHIP_ROLES: RestaurantRoles["roles"] = MEMBERSHIP_ROLES.map((key) => ({
  key,
  label: BUILT_IN_ROLES[key].label,
  description: BUILT_IN_ROLES[key].description,
}));

const cache = new Map<string, Promise<RestaurantRoles>>();

function loadRoles(restaurantId: string): Promise<RestaurantRoles> {
  let pending = cache.get(restaurantId);
  if (!pending) {
    pending = platformRequest<RestaurantRoles>(`/api/platform/restaurants/${restaurantId}/roles`);
    // A failed request is asked again next time.
    pending.catch(() => cache.delete(restaurantId));
    cache.set(restaurantId, pending);
  }
  return pending;
}

/** Roles of a restaurant; the built-in ones at once, its custom ones when loaded. */
export function useRestaurantRoles(restaurantId: string | null | undefined): RestaurantRoles {
  const [loaded, setLoaded] = useState<{ id: string; roles: RestaurantRoles } | null>(null);
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    loadRoles(restaurantId)
      .then((roles) => {
        if (!cancelled) setLoaded({ id: restaurantId, roles });
      })
      .catch(() => {
        // The built-in roles are offered anyway.
      });
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);
  return loaded && loaded.id === restaurantId
    ? loaded.roles
    : { roles: BUILT_IN_MEMBERSHIP_ROLES, customRoles: [] };
}

/** A choice as the select holds it: "role:host" or "custom:<id>". */
export function roleValue(member: { role: string; customRoleId?: string | null }): string {
  return member.customRoleId ? `custom:${member.customRoleId}` : `role:${member.role}`;
}

/** The request body for a choice: `{ role }` or `{ customRoleId }`. */
export function roleBody(value: string): { role: string } | { customRoleId: string } {
  return value.startsWith("custom:") ? { customRoleId: value.slice(7) } : { role: value.slice(5) };
}

export function roleValueLabel(value: string, roles: RestaurantRoles): string {
  if (value.startsWith("custom:")) {
    return roles.customRoles.find((c) => c.id === value.slice(7))?.name ?? "Eigene Rolle";
  }
  const key = value.slice(5);
  return roles.roles.find((r) => r.key === key)?.label ?? key;
}

export function MembershipRoleSelect({
  id,
  restaurantId,
  value,
  onChange,
  disabled,
  label,
  className,
}: {
  id?: string;
  restaurantId: string | null | undefined;
  /** "role:<key>" or "custom:<id>". */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Accessible name when no visible label points at the select. */
  label?: string;
  className?: string;
}) {
  const roles = useRestaurantRoles(restaurantId);
  // A value that is not on offer (a custom role that is still loading, or one
  // that was deleted) stays selectable, so the select never shows another role.
  const known =
    roles.roles.some((r) => `role:${r.key}` === value) || roles.customRoles.some((c) => `custom:${c.id}` === value);
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      className={
        className ??
        "input-underline min-h-11 sm:pointer-fine:min-h-0 max-w-full py-1.5 pr-6 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent cursor-pointer disabled:opacity-60"
      }
    >
      {!known && <option value={value}>{roleValueLabel(value, roles)}</option>}
      {roles.roles.map((r) => (
        <option key={r.key} value={`role:${r.key}`}>
          {r.label}
        </option>
      ))}
      {roles.customRoles.length > 0 && (
        <optgroup label="Eigene Rollen des Restaurants">
          {roles.customRoles.map((c) => (
            <option key={c.id} value={`custom:${c.id}`}>
              {c.name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
