/** Whether an event or an activity may be paid online: guests can pay to the restaurant's Stripe account, and there is a price. */
import { eq } from "drizzle-orm";
import { validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { organisations, restaurants } from "@/lib/db/schema";
import { accountForPayment, paymentAccountOf } from "@/lib/payments/account";
import { canCharge } from "@/lib/payments/account-state";
import { paymentsConfigured } from "@/lib/payments/config";
import type { PaymentMode } from "@/lib/payments/guarantee";
import type { Conn } from "@/lib/payments/store";
import { SMALLEST_TICKET_CENTS } from "./terms";

/**
 * The answer that refuses the change, or null. `cents`: the least a guest
 * would pay. The account is asked only when it is switched on: one that
 * stops later closes the sale (`canSell`), not the form.
 */
export async function refuseOnline(
  restaurantId: string,
  next: { paymentMode?: PaymentMode; cents: number; priceField: string },
  before?: { paymentMode: PaymentMode },
): Promise<Response | null> {
  const mode = next.paymentMode ?? before?.paymentMode ?? "on_site";
  if (mode !== "online") return null;
  if (next.cents < SMALLEST_TICKET_CENTS) return validationError({ [next.priceField]: "Wer beim Buchen zahlt, zahlt mindestens 1 €." });
  if (before?.paymentMode === "online") return null;
  const [restaurant] = await db.select({ orgId: restaurants.orgId }).from(restaurants).where(eq(restaurants.id, restaurantId));
  const usable = paymentsConfigured() && (await accountForPayment(restaurant?.orgId ?? null)).usable;
  return usable ? null : validationError({ paymentMode: "Dafür braucht es ein Stripe-Konto, das Zahlungen annehmen kann." });
}

/** Whoever sells charges no VAT (lib/payments/vat.ts). Asked when something is sold; an old purchase keeps what its terms say. */
export async function isSmallBusiness(orgId: string | null, conn: Conn = db): Promise<boolean> {
  if (!orgId) return false;
  const [org] = await conn.select({ small: organisations.smallBusiness }).from(organisations).where(eq(organisations.id, orgId));
  return org?.small ?? false;
}

/** Can guests buy right now, as far as we know? Asks Stripe nothing, for lists. */
export async function canSell(orgId: string | null): Promise<boolean> {
  const account = paymentsConfigured() ? await paymentAccountOf(orgId) : null;
  return !!account && canCharge(account);
}
