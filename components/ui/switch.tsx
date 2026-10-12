"use client";

import { cn } from "@/lib/utils";

/**
 * An on/off switch: a 44 × 24 track. On a touch screen (`pointer: coarse`)
 * the button around it is 44 px high, so the whole control meets the 44 px
 * rule (owner, 2026-10-12) while the track looks the same; with a mouse the
 * button is the track, and a pseudo-element still gives it 44 px to hit.
 */
export function Switch({
  checked,
  onChange,
  disabled,
  label,
  offTrackClassName = "bg-[var(--color-surface-container-high)]",
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** The accessible name. */
  label: string;
  /** Colour of the track when off. */
  offTrackClassName?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 pointer-coarse:h-11 flex-shrink-0 items-center cursor-pointer",
        "before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-[''] pointer-coarse:before:hidden",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
          checked ? "bg-[var(--color-primary)]" : offTrackClassName,
        )}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </span>
    </button>
  );
}
