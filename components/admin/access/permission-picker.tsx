"use client";

import { useId, useMemo, useState } from "react";
import { PERMISSIONS, PERMISSION_GROUPS, type Permission } from "@/lib/permissions/catalogue";
import {
  PERMISSION_REQUIRES,
  blockedBy,
  groupPermissions,
  missingRequirements,
  permissionLabel,
  summarisePermissions,
  togglePermission,
} from "@/lib/permissions/describe";
import { cn } from "@/lib/utils";
import { FOCUS, TextAction } from "./ui";

type Note = { group: string; text: string };

function quoted(keys: readonly Permission[]): string {
  return keys.map((k) => `„${permissionLabel(k)}“`).join(", ");
}

/**
 * Pick permissions by catalogue group. A permission that builds on another
 * one is listed indented below it: selecting it selects what it needs, and
 * clearing a needed one clears what builds on it. Both are said out loud
 * under the group, so nothing changes silently.
 *
 * `reasonFor` returns why a permission cannot be picked here (the person
 * does not hold it, the role does not allow it), or null when it can.
 */
export function PermissionPicker({
  universe,
  selected,
  onChange,
  reasonFor,
  disabled = false,
}: {
  universe: readonly Permission[];
  selected: ReadonlySet<Permission>;
  onChange: (next: Set<Permission>) => void;
  reasonFor?: (permission: Permission) => string | null;
  disabled?: boolean;
}) {
  const baseId = useId();
  const [note, setNote] = useState<Note | null>(null);

  const groups = useMemo(() => groupPermissions(universe), [universe]);

  // Pickable: offered here, not refused, and everything it needs is pickable.
  const available = useMemo(() => {
    const direct = new Set(universe.filter((p) => !reasonFor?.(p)));
    return new Set([...direct].filter((p) => blockedBy(p, direct).length === 0));
  }, [universe, reasonFor]);

  function reasonText(permission: Permission): string | null {
    const own = reasonFor?.(permission);
    if (own) return own;
    if (available.has(permission)) return null;
    const needs = blockedBy(permission, new Set(universe.filter((p) => !reasonFor?.(p))));
    return `Braucht ${quoted(needs)}, was hier nicht vergeben werden kann.`;
  }

  function toggle(group: string, permission: Permission, on: boolean) {
    const result = togglePermission(selected, permission, on, available);
    onChange(result.next);
    if (result.added.length > 0) {
      setNote({ group, text: `Mit ausgewählt, weil es dafür nötig ist: ${quoted(result.added)}.` });
    } else if (result.removed.length > 0) {
      setNote({ group, text: `Mit entfernt, weil es darauf aufbaut: ${quoted(result.removed)}.` });
    } else {
      setNote(null);
    }
  }

  function setGroup(group: string, keys: Permission[], on: boolean) {
    let next = new Set(selected);
    for (const key of keys) {
      if (!available.has(key)) continue;
      next = togglePermission(next, key, on, available).next;
    }
    onChange(next);
    setNote(null);
  }

  const inconsistent = missingRequirements(new Set([...selected].filter((p) => universe.includes(p))));

  return (
    <div className="space-y-8">
      {inconsistent.length > 0 && (
        <p className="text-sm leading-relaxed text-[var(--color-status-pending)]">
          {inconsistent
            .map(
              ({ permission, needs }) =>
                `„${permissionLabel(permission)}“ nützt nur zusammen mit ${quoted(needs)}.`,
            )
            .join(" ")}
        </p>
      )}
      {groups.map((group) => {
        const pickable = group.rows.filter((r) => available.has(r.key));
        const refused = group.rows.filter((r) => !available.has(r.key));
        const chosen = pickable.filter((r) => selected.has(r.key)).length;
        const legendId = `${baseId}-${group.key}`;

        // One sentence per reason, not one per permission.
        const byReason = new Map<string, Permission[]>();
        for (const row of refused) {
          const reason = reasonText(row.key) ?? "Hier nicht verfügbar.";
          byReason.set(reason, [...(byReason.get(reason) ?? []), row.key]);
        }

        return (
          <fieldset key={group.key} aria-labelledby={legendId} className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div id={legendId} className="text-sm font-semibold text-[var(--color-on-surface)]">
                {group.label}
                {pickable.length > 0 && (
                  <span className="ml-2 font-normal text-[var(--color-on-surface-variant)]">
                    {chosen} von {pickable.length}
                  </span>
                )}
              </div>
              {pickable.length > 1 && !disabled && (
                <div className="flex gap-4">
                  <TextAction
                    onClick={() => setGroup(group.key, pickable.map((r) => r.key), true)}
                    disabled={chosen === pickable.length}
                    aria-label={`${group.label}: alles auswählen`}
                  >
                    Alles
                  </TextAction>
                  <TextAction
                    onClick={() => setGroup(group.key, pickable.map((r) => r.key), false)}
                    disabled={chosen === 0}
                    aria-label={`${group.label}: nichts auswählen`}
                  >
                    Nichts
                  </TextAction>
                </div>
              )}
            </div>

            <div className="mt-1">
              {pickable.map((row) => {
                const id = `${baseId}-${row.key}`;
                const outside = (
                  (PERMISSION_REQUIRES as Partial<Record<Permission, readonly Permission[]>>)[row.key] ?? []
                ).filter((p) => PERMISSIONS[p].group !== group.key);
                return (
                  <div
                    key={row.key}
                    className={cn(
                      "flex items-start gap-3 py-2",
                      row.depth === 1 && "pl-7",
                      row.depth >= 2 && "pl-14",
                    )}
                  >
                    <input
                      id={id}
                      type="checkbox"
                      checked={selected.has(row.key)}
                      disabled={disabled}
                      onChange={(e) => toggle(group.key, row.key, e.target.checked)}
                      className={cn(
                        "mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer rounded-[3px] accent-[var(--color-primary)] disabled:cursor-default",
                        FOCUS,
                      )}
                    />
                    <label
                      htmlFor={id}
                      className="min-w-0 cursor-pointer text-sm leading-snug text-[var(--color-on-surface)]"
                    >
                      {row.label}
                      {outside.length > 0 && (
                        <span className="block text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                          Braucht auch {quoted(outside)} ({outside
                            .map((p) => PERMISSION_GROUPS[PERMISSIONS[p].group])
                            .join(", ")}).
                        </span>
                      )}
                    </label>
                  </div>
                );
              })}
            </div>

            {note?.group === group.key && (
              <p role="status" className="mt-1 text-xs leading-relaxed text-[var(--color-primary)]">
                {note.text}
              </p>
            )}

            {[...byReason.entries()].map(([reason, keys]) => (
              <p
                key={reason}
                className="mt-2 text-xs leading-relaxed text-[var(--color-on-surface-variant)]"
              >
                <span className="font-medium text-[var(--color-on-surface)]">Nicht verfügbar:</span>{" "}
                {keys.map((k) => permissionLabel(k)).join("; ")}. {reason}
              </p>
            ))}
          </fieldset>
        );
      })}
    </div>
  );
}

/**
 * A permission set in plain words: one line per group, and one line naming
 * the groups without any access.
 */
export function PermissionSummary({
  permissions,
  universe,
  className,
}: {
  permissions: readonly Permission[];
  universe?: readonly Permission[];
  className?: string;
}) {
  const summary = useMemo(() => summarisePermissions(permissions, universe), [permissions, universe]);
  if (summary.groups.length === 0) {
    return (
      <p className={cn("text-sm text-[var(--color-on-surface-variant)]", className)}>
        Keine Berechtigungen.
      </p>
    );
  }
  return (
    <div className={className}>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
        {summary.groups.map((group) => (
          <div key={group.key} className="contents">
            <dt className="font-medium text-[var(--color-on-surface)]">{group.label}</dt>
            <dd className="mb-2 leading-relaxed text-[var(--color-on-surface-variant)] sm:mb-0">
              {group.text}
            </dd>
          </div>
        ))}
      </dl>
      {summary.without.length > 0 && (
        <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          Kein Zugriff auf {summary.without.join(", ")}.
        </p>
      )}
    </div>
  );
}
