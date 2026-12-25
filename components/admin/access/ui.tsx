"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function SectionTitle({
  id,
  children,
  className,
}: {
  id?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h2
      id={id}
      className={cn("font-display text-base font-semibold text-[var(--color-on-surface)]", className)}
    >
      {children}
    </h2>
  );
}

/** On the pages that are opened from "Verbindungen". */
export function BackToConnections() {
  return (
    <Link
      href="/admin/settings/connections"
      className="-ml-1 mb-4 inline-flex items-center gap-1 rounded-[4px] py-1 pr-2 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary)]"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden />
      Verbindungen
    </Link>
  );
}

export function Muted({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("text-sm leading-relaxed text-[var(--color-on-surface-variant)]", className)}>
      {children}
    </p>
  );
}

export function InlineError({ message, className }: { message: string | null; className?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className={cn("text-sm leading-relaxed text-[var(--color-error)]", className)}>
      {message}
    </p>
  );
}

const TONES = {
  neutral: "text-[var(--color-on-surface)]",
  warning: "text-[var(--color-status-pending)]",
  critical: "text-[var(--color-error)]",
} as const;

/** Something that happened or that needs attention; the colour of its headline says which. */
export function Statement({
  tone = "neutral",
  headline,
  children,
  className,
}: {
  tone?: keyof typeof TONES;
  headline?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      {headline && <p className={cn("text-sm font-semibold", TONES[tone])}>{headline}</p>}
      {children && (
        <div
          className={cn(
            "text-sm leading-relaxed",
            headline ? "mt-1 text-[var(--color-on-surface-variant)]" : TONES[tone],
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** A quiet text action inside a row. */
export function TextAction({
  children,
  onClick,
  disabled,
  destructive,
  className,
  ...rest
}: React.ComponentProps<"button"> & { destructive?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-[4px] px-1.5 py-1 -mx-1.5 pointer-coarse:min-h-11 text-sm font-medium cursor-pointer transition-colors disabled:cursor-default disabled:opacity-50",
        destructive
          ? "text-[var(--color-error)] hover:bg-[var(--color-error-container)]/40"
          : "text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)]",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A text field with a sentence-case label and an optional hint. */
export function Field({
  label,
  hint,
  error,
  className,
  id,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null }) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={inputId} className="text-sm font-medium text-[var(--color-on-surface)]">
        {label}
      </label>
      <input
        id={inputId}
        aria-describedby={cn(hint && hintId, error && errorId) || undefined}
        aria-invalid={error ? true : undefined}
        className={cn(
          "input-underline pointer-coarse:min-h-11 w-full min-w-0 py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent",
          error && "border-b-[var(--color-error)]",
        )}
        {...props}
      />
      {hint && !error && (
        <p id={hintId} className="text-xs leading-relaxed text-[var(--color-on-surface-variant)]">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs leading-relaxed text-[var(--color-error)]">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A panel that opens in place under the row or button it belongs to. It
 * takes the focus when it opens; the caller gives it back on close.
 */
export function InlinePanel({
  title,
  titleHidden = false,
  children,
  className,
}: {
  title: string;
  /** It stands right above the panel already. */
  titleHidden?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>(
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
    );
    first?.focus({ preventScroll: false });
  }, []);
  return (
    <div
      ref={ref}
      role="group"
      aria-labelledby={id}
      className={cn("border-y border-[var(--color-surface-container-high)] py-5", className)}
    >
      <h3 id={id} className={cn("text-sm font-semibold text-[var(--color-on-surface)]", titleHidden && "sr-only")}>
        {title}
      </h3>
      <div className={titleHidden ? undefined : "mt-4"}>{children}</div>
    </div>
  );
}

/** "Kopieren" with a short confirmation; falls back to selecting the text. */
export function CopyButton({ value, label = "Kopieren" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
       
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        {copied ? "Kopiert" : label}
      </Button>
      <span role="status" className="sr-only">
        {copied ? "In die Zwischenablage kopiert" : ""}
      </span>
      {failed && (
        <span className="text-xs text-[var(--color-on-surface-variant)]">
          Kopieren ist in diesem Browser nicht möglich. Bitte markieren Sie den Text und kopieren Sie ihn von Hand.
        </span>
      )}
    </>
  );
}

/** "vor 3 Tagen", "heute", for last-use columns. */
export function relativeDay(iso: string | null | undefined, never = "noch nie"): string {
  if (!iso) return never;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return never;
  const minutes = Math.floor((Date.now() - then) / 60000);
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "gestern";
  if (days < 30) return `vor ${days} Tagen`;
  return formatDay(iso);
}

/** A date in Berlin time, the same on the server and in the browser. */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Berlin",
  });
}
