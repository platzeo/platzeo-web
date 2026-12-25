import { BillingError } from "@/lib/billing/errors";

/** Inside for the platform, to help or to look. */
export const isVisitor = (ctx: { via: string }): boolean => ctx.via === "impersonation" || ctx.via === "support";

/** The money on a voucher is the restaurant's and its guests': nobody who is inside for the platform moves it. */
export function refuseVisitors(ctx: { via: string }): void {
  if (isVisitor(ctx)) throw new BillingError("NOT_FOR_PLATFORM", "Mit Gutscheinen arbeitet nur das Restaurant selbst.", 403);
}
