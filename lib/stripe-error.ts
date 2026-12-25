/**
 * What may be logged about an error of Stripe: type, code, decline code,
 * status and request id. The error itself carries the whole answer, with
 * client secrets, payment methods and headers in it, so it never goes into a
 * log or a report as it is.
 */
export function stripeErrorFacts(err: unknown): string | null {
  const e = err as { type?: unknown; code?: unknown; decline_code?: unknown; statusCode?: unknown; requestId?: unknown } | null;
  if (typeof e?.type !== "string" || !e.type.startsWith("Stripe")) return null;
  return [e.type, e.code, e.decline_code, e.statusCode, e.requestId].filter(Boolean).join(" ");
}

/** The error as it may be logged: one of Stripe is reduced to its facts, any other stays. */
export function loggable(err: unknown): unknown {
  const facts = stripeErrorFacts(err);
  return facts ? new Error(facts) : err;
}
