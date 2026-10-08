"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Permission } from "@/lib/permissions/catalogue";
import {
  DEVICE_PERMISSION_LIST,
  DEVICE_PRESETS,
  devicePresetOf,
  effectiveDevicePermissions,
  type DevicePresetKey,
} from "@/lib/permissions/describe";
import { cn } from "@/lib/utils";
import { PermissionPicker, PermissionSummary } from "./permission-picker";
import { FOCUS, InlineError } from "./ui";

type Choice = DevicePresetKey | "custom";

/** "Service", "Empfang", "Leitung" or "Eigene Auswahl" for a stored set. */
export function deviceScopeLabel(stored: readonly Permission[] | null): string {
  const key = devicePresetOf(stored);
  return key === "custom" ? "Eigene Auswahl" : (DEVICE_PRESETS.find((p) => p.key === key)?.label ?? "");
}

/**
 * Choose what a staff device may do: one of three presets in plain words or
 * an own selection. Whatever is chosen, the device only ever gets what the
 * paired person's role allows as well; the summary shows the outcome.
 */
export function DeviceAccessChooser({
  personName,
  roleLabel,
  rolePermissions,
  heldPermissions,
  initial,
  submitLabel,
  pendingLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  personName: string;
  roleLabel: string;
  /** What the paired person's role holds in this restaurant. */
  rolePermissions: readonly Permission[];
  /** What the signed-in person holds: nobody hands out more. */
  heldPermissions: readonly Permission[];
  /** The set stored for the device today; undefined for a new device. */
  initial?: readonly Permission[] | null;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (permissions: Permission[] | null) => void;
  onCancel: () => void;
}) {
  const name = useId();
  const held = useMemo(() => new Set(heldPermissions), [heldPermissions]);
  const role = useMemo(() => new Set(rolePermissions), [rolePermissions]);

  const startChoice: Choice = initial === undefined ? defaultChoice(rolePermissions) : devicePresetOf(initial);
  const [choice, setChoice] = useState<Choice>(startChoice);
  const [custom, setCustom] = useState<Set<Permission>>(
    () => new Set(effectiveDevicePermissions(rolePermissions, initial ?? null)),
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const preset = DEVICE_PRESETS.find((p) => p.key === choice) ?? null;
  const stored: Permission[] | null =
    choice === "custom"
      ? DEVICE_PERMISSION_LIST.filter((p) => custom.has(p))
      : (preset?.permissions ?? null);
  const effective = effectiveDevicePermissions(rolePermissions, stored);

  const reasonFor = useCallback(
    (p: Permission) => {
      if (!role.has(p)) return `Die Rolle ${roleLabel} von ${personName} erlaubt das nicht.`;
      if (!held.has(p)) return "Sie haben diese Berechtigung selbst nicht und können sie deshalb nicht vergeben.";
      return null;
    },
    [role, held, roleLabel, personName],
  );

  function pick(next: Choice) {
    setLocalError(null);
    if (next === "custom" && choice !== "custom") {
      // Start the own selection from what the preset would have given.
      setCustom(new Set(effective));
    }
    setChoice(next);
  }

  const options: Array<{ key: Choice; label: string; description: string; refused: string | null }> = [
    ...DEVICE_PRESETS.map((p) => ({
      key: p.key as Choice,
      label: p.label,
      description: p.description,
      refused:
        p.permissions && p.permissions.some((perm) => !held.has(perm))
          ? "Enthält Rechte, die Sie selbst nicht haben. Sie können diese Auswahl deshalb nicht vergeben."
          : null,
    })),
    {
      key: "custom",
      label: "Eigene Auswahl",
      description: "Sie legen einzeln fest, was das Gerät darf.",
      refused: null,
    },
  ];

  const cutByRole = stored !== null && preset !== null && stored.some((p) => !role.has(p));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (choice === "custom" && (stored?.length ?? 0) === 0) {
          setLocalError("Bitte wählen Sie mindestens eine Berechtigung aus.");
          return;
        }
        onSubmit(stored);
      }}
    >
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium text-[var(--color-on-surface)]">
          Was darf dieses Gerät?
        </legend>
        <div className="mt-2">
          {options.map((option) => {
            const id = `${name}-${option.key}`;
            const off = pending || !!option.refused;
            return (
              <div key={option.key} className="flex items-start gap-3 py-2">
                <input
                  id={id}
                  type="radio"
                  name={name}
                  checked={choice === option.key}
                  disabled={off}
                  onChange={() => pick(option.key)}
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
                      "block text-sm font-medium",
                      option.refused
                        ? "text-[var(--color-on-surface-variant)]"
                        : "cursor-pointer text-[var(--color-on-surface)]",
                    )}
                  >
                    {option.label}
                  </label>
                  <p id={`${id}-text`} className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
                    {option.refused ?? option.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>

      {choice === "custom" ? (
        <div className="mt-5 max-w-2xl">
          <PermissionPicker
            universe={DEVICE_PERMISSION_LIST}
            selected={custom}
            onChange={(next) => {
              setCustom(next);
              setLocalError(null);
            }}
            reasonFor={reasonFor}
            disabled={pending}
          />
        </div>
      ) : (
        <div className="mt-5 max-w-2xl">
          <p className="text-sm font-medium text-[var(--color-on-surface)]">
            Das Gerät kann damit, zusammen mit der Rolle {roleLabel} von {personName}:
          </p>
          {cutByRole && (
            <p className="mt-1 text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
              Die Rolle {roleLabel} erlaubt weniger als diese Auswahl. Das Gerät bekommt nur, was
              beides erlaubt.
            </p>
          )}
          <PermissionSummary permissions={effective} universe={DEVICE_PERMISSION_LIST} className="mt-3" />
        </div>
      )}

      <InlineError message={localError ?? error} className="mt-4" />
      <div className="mt-5 flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} className={FOCUS}>
          {pending ? pendingLabel : submitLabel}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel} className={FOCUS}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

/**
 * The preset to start from for a new device: "Empfang", whoever pairs it and
 * for whomever (decision R10). Most paired devices are shared tablets at the
 * door, so a device with the rights of an owner or manager has to be chosen
 * on purpose. A role that holds less than "Empfang" (service) starts on the
 * narrower preset that already gives it everything.
 */
export function defaultChoice(rolePermissions: readonly Permission[]): Choice {
  const all = effectiveDevicePermissions(rolePermissions, null).length;
  for (const preset of DEVICE_PRESETS) {
    if (preset.key === "lead") break;
    if (effectiveDevicePermissions(rolePermissions, preset.permissions).length === all) return preset.key;
  }
  return "host";
}
