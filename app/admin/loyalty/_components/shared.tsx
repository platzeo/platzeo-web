"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_TIMEZONE } from "@/lib/dates";
import { unitLabel, unitLabelDative } from "@/lib/loyalty/units";
import type { CardStatus } from "./types";

/** "31.10.2026": the restaurant's calendar day of an instant. */
export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

const NUMBER = new Intl.NumberFormat("de-DE");

/** "1.000.603" */
export function num(n: number): string {
  return NUMBER.format(n);
}

/** "1 Seemeile", "40 Seemeilen" */
export function units(
  program: { mode: "stamp" | "points"; unitNameSingular: string | null; unitNamePlural: string | null },
  n: number,
): string {
  return `${num(n)} ${unitLabel(program, n)}`;
}

/** After "von" or "ab" (dative): "10 Mühlrädern", "1 Punkt" (S3CE-04). */
export function unitsDative(
  program: { mode: "stamp" | "points"; unitNameSingular: string | null; unitNamePlural: string | null },
  n: number,
): string {
  return `${num(n)} ${unitLabelDative(program, n)}`;
}

export const controlCls =
  "w-full min-h-11 border border-[var(--color-outline-variant)] rounded-md px-3 py-2 text-sm pointer-coarse:text-base bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] disabled:opacity-60 aria-[invalid=true]:border-[var(--color-error)]";

/**
 * A group of settings: a heading with a one-line explanation and its fields
 * below. Groups sit on one surface and are separated by space, not by boxes.
 *
 * `disabled` switches the fields off and leaves the heading alone, so a role
 * that may only read can still open the group (V2G-201). `intro` stands above
 * the fields and stays usable then (a link, a copy button).
 */
export function Section({
  title,
  description,
  defaultOpen = true,
  disabled = false,
  openSignal = 0,
  intro,
  children,
}: {
  title: string;
  description?: string;
  defaultOpen?: boolean;
  disabled?: boolean;
  /**
   * Counted up to open the group from outside (a field in it has a message).
   * The group is not mounted anew for that: what was typed in it stays.
   */
  openSignal?: number;
  intro?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [seenSignal, setSeenSignal] = useState(openSignal);
  if (seenSignal !== openSignal) {
    setSeenSignal(openSignal);
    if (openSignal > seenSignal) setOpen(true);
  }
  const id = useId();
  return (
    <section className="py-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="w-full min-h-11 flex items-center gap-3 text-left rounded-md -mx-2 px-2 hover:bg-[var(--color-surface-container-low)]"
      >
        <span className="flex-1 min-w-0 py-1.5">
          <span className="block font-display font-semibold text-[var(--color-on-surface)]">{title}</span>
          {description && (
            <span className="block text-sm text-[var(--color-on-surface-variant)]">{description}</span>
          )}
        </span>
        <ChevronDown
          className={cn("w-4 h-4 shrink-0 text-[var(--color-on-surface-variant)] transition-transform", open && "rotate-180")}
        />
      </button>
      <div id={id} hidden={!open} className="pt-3 pb-4 space-y-4">
        {intro}
        <fieldset disabled={disabled} className="min-w-0 space-y-4">
          {children}
        </fieldset>
      </div>
    </section>
  );
}

/**
 * Label, control and hint. The label wraps the control, so a click on the
 * text puts the cursor into the field.
 */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  // Hint and error sit outside the label: they describe the field, they are
  // not part of its name.
  return (
    <div className={className}>
      <label className="block">
        <span className="block text-sm font-medium mb-1 text-[var(--color-on-surface)]">{label}</span>
        {children}
      </label>
      {error ? (
        <p role="alert" className="text-xs text-[var(--color-error)] mt-1">
          {error}
        </p>
      ) : (
        hint && <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">{hint}</p>
      )}
    </div>
  );
}

export function Toggle({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={cn("flex items-start gap-3 py-1.5 min-h-11", disabled ? "opacity-60" : "cursor-pointer")}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 shrink-0 accent-[var(--color-primary)]"
      />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-[var(--color-on-surface-variant)]">{description}</span>}
      </span>
    </label>
  );
}

/** A card's state as plain words; an active card needs none. */
export function StatusText({ status, className }: { status: CardStatus; className?: string }) {
  if (status === "active") return null;
  return (
    <span
      className={cn(
        "text-sm font-medium",
        status === "blocked" ? "text-[var(--color-error)]" : "text-[var(--color-on-surface-variant)]",
        className,
      )}
    >
      {status === "blocked" ? "Gesperrt" : "Abgelaufen"}
    </span>
  );
}

/** A line that says why the page is read-only, with the way out where there is one. */
export function Note({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warning" }) {
  return (
    <div
      className="bg-[var(--color-surface-container-low)] px-4 py-3 text-sm leading-snug text-[var(--color-on-surface)] rounded-r-md"
      style={{
        borderLeft: `4px solid ${tone === "warning" ? "var(--color-status-pending)" : "var(--color-outline)"}`,
      }}
    >
      {children}
    </div>
  );
}
