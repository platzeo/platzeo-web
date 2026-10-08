"use client";

/**
 * Above a list whose refresh failed: the rows stay as they were, and this
 * line says that they may be out of date. A list that never arrived shows
 * its own error instead of rows, not this line.
 */
export function StaleLine({
  message,
  onRetry,
  busy = false,
  className = "",
}: {
  message: string;
  onRetry: () => void;
  busy?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      data-testid="stale-line"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--color-on-surface)] ${className}`}
    >
      <p className="min-w-0">
        <span className="font-semibold text-[var(--color-error)]">{message}</span> Sie sehen den Stand von vorhin.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={onRetry}
        className="min-h-9 [@media(pointer:coarse)]:min-h-11 font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60"
      >
        Erneut versuchen
      </button>
    </div>
  );
}
