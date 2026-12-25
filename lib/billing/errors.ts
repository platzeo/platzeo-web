/**
 * Errors of the billing operations and how they become HTTP responses.
 * For the server: routes, library code and tests.
 */

import { reportError } from "@/lib/error-report";
import { loggable, stripeErrorFacts } from "@/lib/stripe-error";

/** A refusal the billing page shows to the owner. `code` is stable, `message` is German. */
export class BillingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

/** Thrown for Stripe events a retry cannot fix (unknown organisation, unknown price). */
export class PermanentBillingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentBillingError";
  }
}

/**
 * Turn what a billing operation threw into a response: our own refusals with
 * their message, Stripe errors as a handled 502 (402 for a declined card),
 * never a bare 500 without a body.
 */
export function billingErrorResponse(err: unknown): Response {
  if (err instanceof BillingError) {
    return Response.json({ error: err.message, code: err.code }, { status: err.status });
  }
  const e = err as { type?: string; code?: string; message?: string };
  if (typeof e?.type === "string" && e.type.startsWith("Stripe")) {
    console.error("[billing] Stripe error:", stripeErrorFacts(err));
    if (e.type === "StripeCardError") {
      return Response.json(
        {
          error: "Die Zahlung wurde abgelehnt. Bitte prüfen Sie Ihr Zahlungsmittel im Kundenportal.",
          code: "payment_declined",
        },
        { status: 402 },
      );
    }
    reportError(loggable(err), { source: "billing" });
    return Response.json(
      {
        error: "Die Zahlungsabwicklung hat die Anfrage nicht angenommen. Bitte versuchen Sie es erneut.",
        code: "stripe_error",
      },
      { status: 502 },
    );
  }
  console.error("[billing] unexpected error:", err);
  return Response.json(
    { error: "Die Anfrage konnte nicht verarbeitet werden.", code: "billing_error" },
    { status: 500 },
  );
}
