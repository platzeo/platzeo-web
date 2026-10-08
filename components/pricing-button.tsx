"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isPlanId } from "@/lib/billing/plans";
import { NETWORK_ERROR_MESSAGE, billingErrorMessage } from "@/lib/billing/page-texts";

/**
 * The button under a plan on the pricing page. It does what its label says
 * for whoever clicks it:
 *
 *  - not signed in: the signup form, with the plan remembered (the 14-day
 *    trial starts there, nothing is paid);
 *  - signed in and allowed to manage billing: the billing page of the admin
 *    with this plan opened, where the price and, for a plan change, the
 *    prorated amount are shown before anything is booked;
 *  - signed in without that right, or without a usable restaurant: a
 *    sentence saying so, in place.
 *
 * It never starts a checkout itself.
 */
export function PricingButton({
  plan,
  highlighted,
  className,
  children,
}: {
  plan: string;
  highlighted: boolean;
  /** Replaces the default look of the button (the pricing page sets its own). */
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setMessage(null);
    const query = isPlanId(plan) ? `?plan=${plan}` : "";
    let leaving = false;
    try {
      // A visitor is asked nothing about billing: the session answer is 200
      // with `null` for them, where the billing route would log a 401 in the
      // browser console of everybody who clicks a plan (V2A-203).
      const sessionRes = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
      const session: unknown = sessionRes.ok ? await sessionRes.json().catch(() => null) : null;
      if (sessionRes.ok && !(session as { user?: unknown } | null)?.user) {
        leaving = true;
        router.push(`/signup${query}`);
        return;
      }
      const res = await fetch("/api/billing/status", { credentials: "include", cache: "no-store" });
      if (res.status === 401) {
        leaving = true;
        router.push(`/signup${query}`);
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) {
        if ((body as { canManage?: unknown } | null)?.canManage === true) {
          leaving = true;
          router.push(`/admin/billing${query}`);
          return;
        }
        setMessage(
          "Sie sind angemeldet, dürfen den Tarif aber nicht ändern. Das kann die Inhaberin oder der Inhaber Ihres Restaurants.",
        );
        return;
      }
      setMessage(billingErrorMessage(res.status, body));
    } catch {
      setMessage(NETWORK_ERROR_MESSAGE);
    } finally {
      // Stay busy while the next page is on its way.
      if (!leaving) setLoading(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        data-plan={plan}
        onClick={handleClick}
        disabled={loading}
        className={`${
          className ??
          `w-full h-11 rounded-md text-sm font-medium transition-colors ${
            highlighted
              ? "bg-white text-[var(--color-primary)] hover:bg-white/90"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
          }`
        } disabled:opacity-60`}
      >
        {loading ? "Einen Moment …" : children}
      </button>
      {message && (
        <p
          role="alert"
          className={`mt-3 text-sm leading-relaxed ${
            highlighted ? "text-white" : "text-[var(--color-on-surface)]"
          }`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
