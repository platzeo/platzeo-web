"use client";

import { useCallback, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  NETWORK_ERROR_MESSAGE,
  billingErrorMessage,
  type Tone,
} from "@/lib/billing/page-texts";

// ── Requests ─────────────────────────────────────────────────────────

/** A refused billing request, with the German sentence to show. */
export class BillingRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = "BillingRequestError";
  }
}

/**
 * Call a billing route. Resolves with the JSON body; rejects with a
 * `BillingRequestError` whose message is ready to be shown. A lost session
 * sends the browser to the login page and comes back here afterwards.
 */
export async function billingRequest<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT"; json?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.json === undefined ? "GET" : "POST"),
      credentials: "include",
      headers: init.json === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      cache: "no-store",
    });
  } catch {
    throw new BillingRequestError(NETWORK_ERROR_MESSAGE, 0, null);
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return body as T;
  if (res.status === 401 && typeof window !== "undefined") {
    const back = `${window.location.pathname}${window.location.search}`;
    // The session has ended: a full load of the login page (and no router in a helper).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  const code =
    body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string"
      ? (body as { code: string }).code
      : null;
  throw new BillingRequestError(billingErrorMessage(res.status, body), res.status, code);
}

/** `pending` and `error` for one action; `run` never throws. */
export function useBillingAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy.current) return undefined;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : NETWORK_ERROR_MESSAGE);
      return undefined;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  return { pending, error, run, clearError: useCallback(() => setError(null), []) };
}

// ── Layout pieces ────────────────────────────────────────────────────

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6">
      <h2
        id={`${id}-title`}
        className="font-display text-base font-semibold text-[var(--color-on-surface)]"
      >
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

const TONE_COLOR: Record<Tone, string> = {
  neutral: "var(--color-primary)",
  warning: "var(--color-status-pending)",
  critical: "var(--color-error)",
};

/** A statement with the 4px accent line of the design system. */
export function Statement({
  tone = "neutral",
  headline,
  children,
}: {
  tone?: Tone;
  headline: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="pl-4" style={{ borderLeft: `4px solid ${TONE_COLOR[tone]}` }}>
      <p className="text-sm font-semibold text-[var(--color-on-surface)]">{headline}</p>
      {children && (
        <div className="mt-1 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          {children}
        </div>
      )}
    </div>
  );
}

export function Muted({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("text-sm leading-relaxed text-[var(--color-on-surface-variant)]", className)}>
      {children}
    </p>
  );
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-3 text-sm leading-relaxed text-[var(--color-error)]">
      {message}
    </p>
  );
}

/**
 * A ratio against a limit. The unfilled track is a lighter step of the fill,
 * so the state reads across the whole bar; the numbers stand next to it as
 * text, the bar only repeats them.
 */
export function Meter({
  value,
  max,
  tone = "neutral",
  label,
}: {
  value: number;
  max: number;
  tone?: Tone;
  /** Read out instead of the bar, e.g. "37 von 50". */
  label: string;
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const color = TONE_COLOR[tone];
  // A sliver stays visible for small values, and a full bar is exactly full.
  const width = share === 0 ? 0 : Math.max(1.5, share * 100);
  return (
    <svg
      role="img"
      aria-label={label}
      width="100%"
      height="8"
      className="block max-w-md"
      preserveAspectRatio="none"
    >
      <rect x="0" y="0" width="100%" height="8" rx="4" fill={color} opacity="0.16" />
      {width > 0 && <rect x="0" y="0" width={`${width}%`} height="8" rx="4" fill={color} />}
    </svg>
  );
}

/**
 * An action that asks once more before it runs: the button turns into a
 * question with a confirm and a back button, in place.
 */
export function ConfirmAction({
  label,
  question,
  confirmLabel,
  onConfirm,
  pending,
  variant = "secondary",
  destructive = false,
  disabled = false,
}: {
  label: string;
  question: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  pending: boolean;
  variant?: "primary" | "secondary" | "tertiary";
  destructive?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open) {
    return (
      <Button variant={variant} onClick={() => setOpen(true)} disabled={disabled}>
        {label}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="rounded-lg bg-[var(--color-surface-container-low)] px-4 py-4"
    >
      <div id={id} className="text-sm leading-relaxed text-[var(--color-on-surface)]">
        {question}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant={destructive ? "destructive" : "primary"}
          disabled={pending}
          onClick={async () => {
            await onConfirm();
            setOpen(false);
          }}
        >
          {pending ? "Einen Moment …" : confirmLabel}
        </Button>
        <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
          Abbrechen
        </Button>
      </div>
    </div>
  );
}
