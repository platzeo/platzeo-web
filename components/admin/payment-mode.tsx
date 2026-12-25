"use client";

import Link from "next/link";
import { Select } from "@/components/ui/input";
import type { PaymentMode } from "@/lib/payments/guarantee";
import { useAdminStore } from "@/lib/store";

export const usePaymentsHere = () => useAdminStore().restaurant?.guestPayments ?? "off";

/**
 * "Vor Ort zahlen" or "Beim Buchen zahlen" for an event or an activity with
 * a price. Not there while guest payments are not set up on this server;
 * without a Stripe account that works the second choice cannot be picked.
 */
export function PaymentModeSelect({
  id,
  value,
  onChange,
  error,
}: {
  id?: string;
  value: PaymentMode;
  onChange: (mode: PaymentMode) => void;
  error?: string;
}) {
  const here = usePaymentsHere();
  if (here === "off" && value === "on_site") return null;
  const locked = here !== "ready" && value === "on_site";
  return (
    <div className="min-w-0">
      <Select
        id={id}
        label="Bezahlung"
        value={value}
        disabled={locked}
        onChange={(e) => onChange(e.target.value as PaymentMode)}
        options={[
          { value: "on_site", label: "Vor Ort zahlen" },
          { value: "online", label: "Beim Buchen zahlen" },
        ]}
        error={error}
      />
      {locked && (
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
          Beim Buchen zahlen geht mit einem Stripe-Konto.{" "}
          <Link href="/admin/settings?tab=booking&stripe=account" className="text-[var(--color-primary)] underline underline-offset-2">
            Einrichten
          </Link>
        </p>
      )}
    </div>
  );
}
