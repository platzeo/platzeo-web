"use client";

/**
 * A list of sections or filters on a phone: one field instead of a row of
 * buttons that breaks into several lines or runs out of the screen. The
 * buttons stay for wider screens.
 */
export function SectionSelect<Id extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  /** The accessible name. */
  label: string;
  value: Id;
  options: readonly { id: Id; label: string }[];
  onChange: (id: Id) => void;
  /** Says up to which width it shows, like "md:hidden". */
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as Id)}
      className={`h-11 w-full rounded-md bg-[var(--color-surface-container)] px-3 text-base font-medium text-[var(--color-on-surface)] cursor-pointer ${className}`}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
