import { BillingError } from "@/lib/billing/errors";

/** The money on a voucher is the restaurant's and its guests': nobody who is inside for the platform moves it. */
export function refuseVisitors(ctx: { via: string }): void {
  if (ctx.via === "impersonation") throw new BillingError("NOT_FOR_PLATFORM", "Mit Gutscheinen arbeitet nur das Restaurant selbst.", 403);
}
