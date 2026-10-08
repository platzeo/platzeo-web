"use client";

import { useId } from "react";
import type { Permission } from "@/lib/permissions/catalogue";
import { cn } from "@/lib/utils";
import { FOCUS } from "./ui";

export type BuiltInRoleOption = {
  key: string;
  label: string;
  description: string;
  permissions: Permission[];
  assignable: boolean;
};

export type CustomRoleOption = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  memberCount: number;
  assignable: boolean;
};

/** "builtin:host" or "custom:<uuid>". */
export type RoleValue = string;

export function roleValueOf(member: { role: string; customRole: { id: string } | null }): RoleValue {
  return member.customRole ? `custom:${member.customRole.id}` : `builtin:${member.role}`;
}

/** The body the team routes expect for a picked role. */
export function roleBody(value: RoleValue): { role: string } | { customRoleId: string } {
  return value.startsWith("custom:")
    ? { customRoleId: value.slice("custom:".length) }
    : { role: value.slice("builtin:".length) };
}

export const NOT_ASSIGNABLE =
  "Diese Rolle enthält Rechte, die Sie selbst nicht haben. Sie können sie deshalb nicht vergeben.";

/**
 * One radio per role with its one-line description. Roles the caller cannot
 * hand out stay in the list, switched off, with the reason.
 */
export function RolePicker({
  legend,
  roles,
  customRoles,
  value,
  onChange,
  disabled = false,
}: {
  legend: string;
  roles: BuiltInRoleOption[];
  customRoles: CustomRoleOption[];
  value: RoleValue;
  onChange: (value: RoleValue) => void;
  disabled?: boolean;
}) {
  const name = useId();
  const options = [
    ...roles.map((r) => ({
      value: `builtin:${r.key}`,
      label: r.label,
      description: r.description,
      assignable: r.assignable,
    })),
    ...customRoles.map((r) => ({
      value: `custom:${r.id}`,
      label: r.name,
      description: r.description || "Eigene Rolle dieses Restaurants.",
      assignable: r.assignable,
    })),
  ];

  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-[var(--color-on-surface)]">{legend}</legend>
      <div className="mt-2">
        {options.map((option) => {
          const id = `${name}-${option.value}`;
          const off = disabled || !option.assignable;
          return (
            <div key={option.value} className="flex items-start gap-3 py-2">
              <input
                id={id}
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                disabled={off}
                onChange={() => onChange(option.value)}
                aria-describedby={`${id}-text`}
                className={cn(
                  "mt-0.5 h-[18px] w-[18px] flex-shrink-0 cursor-pointer accent-[var(--color-primary)] disabled:cursor-default",
                  FOCUS,
                )}
              />
              <div className="min-w-0">
                <label
                  htmlFor={id}
                  className={cn(
                    "block break-words text-sm font-medium",
                    off
                      ? "text-[var(--color-on-surface-variant)]"
                      : "cursor-pointer text-[var(--color-on-surface)]",
                  )}
                >
                  {option.label}
                </label>
                <p
                  id={`${id}-text`}
                  className="break-words text-xs leading-relaxed text-[var(--color-on-surface-variant)]"
                >
                  {option.assignable ? option.description : NOT_ASSIGNABLE}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
