"use client";

import { useId } from "react";

/**
 * A labelled text field of the guest account pages: the label above in
 * normal writing, 16 px text (iOS zooms into smaller fields), the error
 * below it.
 */
export function MyField({
  label,
  value,
  onChange,
  error,
  hint,
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1 text-[var(--color-on-surface)]">
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`w-full h-12 px-3 text-base rounded-md border bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary)] ${
          error ? "border-[var(--color-error)]" : "border-[var(--color-outline-variant)]"
        }`}
        {...props}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-[var(--color-error)] mt-1">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/** What the forms accept as an e-mail address before they ask the server. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}
