import { useId } from "react";
import Link from "next/link";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { cn } from "@/lib/utils";

/*
 * The parts of the account entry pages (login, signup, password reset,
 * invitation). Same type and buttons as the marketing pages (DESIGN.md §7):
 * Manrope, a sentence-case extra-bold heading, flat buttons. Inputs are 48px
 * high with 16px text, so a phone neither needs precise taps nor zooms in
 * when a field gets the focus.
 */

export const authPageClass =
  "flex min-h-screen flex-col bg-[var(--color-surface-container-lowest)] font-display text-[var(--color-on-surface-variant)]";

// A long German word may break instead of leaving the column.
export const authHeadingClass =
  "hyphens-auto text-[2rem] font-extrabold leading-[1.08] tracking-[-0.028em] text-[var(--color-on-surface)] [overflow-wrap:anywhere] [hyphenate-limit-chars:10_4_4] [-webkit-hyphenate-limit-before:4] [-webkit-hyphenate-limit-after:4] sm:text-[2.25rem]";

export const authLinkClass =
  "inline-flex min-h-11 items-center font-medium text-[var(--color-primary)] underline underline-offset-4 transition-opacity hover:opacity-75";

/** One column for login, sign-up and the pages around them: logo, heading, content. */
export function AuthShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className={cn(authPageClass, "items-center px-5 py-6 sm:py-16")}>
      <div className="w-full max-w-[440px]">
        <Link href="/" aria-label="platzeo Startseite" className="mb-6 flex min-h-11 items-center self-start sm:mb-8">
          <PlatzeoLogo className="h-9 w-auto" />
        </Link>
        <h1 className={authHeadingClass}>{title}</h1>
        {intro && <p className="mt-3 leading-relaxed">{intro}</p>}
        <div className="mt-6 sm:mt-8">{children}</div>
      </div>
    </main>
  );
}

/**
 * A labelled input. The label is tied to the input, and an error is tied to
 * it as its description and announced when it appears.
 */
export function AuthField({
  label,
  optional,
  hint,
  error,
  className,
  id,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  optional?: boolean;
  hint?: React.ReactNode;
  error?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const describedBy = [error ? errorId : null, hint && !error ? hintId : null].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-[0.9375rem] font-bold text-[var(--color-on-surface)]">
        {label}
        {optional && (
          <span className="font-normal text-[var(--color-on-surface-variant)]"> (optional)</span>
        )}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cn(
          "input-underline min-h-12 w-full bg-transparent py-2 text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]",
          error && "border-b-[var(--color-error)]",
          className,
        )}
        {...props}
      />
      {hint && !error && (
        <p id={hintId} className="text-[0.9375rem] leading-snug">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-[0.9375rem] leading-snug text-[var(--color-error)]">
          {error}
        </p>
      )}
    </div>
  );
}

/** The flat primary button of a form. */
export function AuthButton({
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-[var(--color-primary)] px-5 text-base font-bold text-white transition-colors hover:bg-[var(--color-primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** A refusal or a confirmation that belongs to the whole form. */
export function AuthMessage({
  tone = "error",
  children,
}: {
  tone?: "error" | "info";
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-md px-4 py-3 text-[0.9375rem] leading-relaxed",
        tone === "error"
          ? "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]"
          : "bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)]",
      )}
    >
      {children}
    </div>
  );
}
