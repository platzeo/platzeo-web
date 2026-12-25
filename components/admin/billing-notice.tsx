"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccess } from "@/components/access-provider";
import {
  billingNotice,
  type BillingOverviewPayload,
  type BillingSummaryPayload,
} from "@/lib/billing/page-texts";

const BILLING_PATH = "/admin/billing";
const REFRESH_MS = 5 * 60_000;

/**
 * One quiet line above every admin page when billing needs attention: the
 * trial is about to end, a payment failed, the quota is nearly or fully
 * used, online booking is paused. Never more than one line; the most urgent
 * case wins (lib/billing/page-texts.ts). People without `billing.read` only
 * learn that online booking is closed, without a link.
 */
export function BillingNotice() {
  const pathname = usePathname() ?? "";
  const { overview } = useAccess();
  const restaurantId = overview.restaurant?.id ?? null;
  // A restaurant without an organisation has no billing state; asking anyway
  // answers 409 on every page and fills the console with failed requests.
  const hasOrganisation = overview.restaurant?.hasOrganisation ?? false;
  const [payload, setPayload] = useState<BillingSummaryPayload | BillingOverviewPayload | null>(null);

  const onBillingPage = pathname === BILLING_PATH;

  useEffect(() => {
    // The billing page says all of this itself, in more detail.
    if (onBillingPage) return;
    if (!hasOrganisation) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/billing/status", { credentials: "include", cache: "no-store" });
        // No organisation, no permission, signed out: nothing to say.
        if (!res.ok) return;
        const data = (await res.json()) as BillingSummaryPayload | BillingOverviewPayload;
        if (!cancelled) setPayload(data);
      } catch {
        // The notice is an extra; a failed request must not disturb the page.
      }
    };
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
    // Reload when the person moves on: an action on the billing page may
    // have changed the state.
  }, [restaurantId, hasOrganisation, pathname, onBillingPage]);

  if (!payload || onBillingPage || !hasOrganisation) return null;
  const notice = billingNotice(payload, { restaurantId });
  if (!notice) return null;

  return (
    <div
      role="status"
      data-billing-notice={notice.kind}
      className={`flex-shrink-0 bg-[var(--color-surface-container-low)] px-4 py-2.5 text-sm leading-snug sm:px-8 ${
        notice.tone === "critical" ? "text-[var(--color-error)]" : "text-[var(--color-on-surface)]"
      }`}
    >
      {notice.text}
      {notice.link && (
        <>
          {" "}
          <Link
            href={notice.upgradeTo ? `${BILLING_PATH}?plan=${notice.upgradeTo}` : BILLING_PATH}
            className="whitespace-nowrap font-medium text-[var(--color-primary)] hover:underline"
          >
            {notice.upgradeTo ? "Tarif wechseln" : "Zur Abrechnung"}
          </Link>
        </>
      )}
    </div>
  );
}
