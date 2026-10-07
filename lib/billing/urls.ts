import { appBaseUrl } from "@/lib/security";

/**
 * Where the admin's billing page lives. Mails, checkout and portal return
 * URLs all point here. Always built from `appBaseUrl()`, never from request
 * headers.
 */
export const BILLING_PAGE_PATH = "/admin/billing";

export function billingPageUrl(query?: Record<string, string>): string {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  return `${appBaseUrl()}${BILLING_PAGE_PATH}${qs}`;
}
