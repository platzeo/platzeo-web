/** Why no text goes out any more, told to the people who pay for them. */
import { and, desc, eq, sql } from "drizzle-orm";
import { sendBillingMail } from "@/lib/billing/notify";
import { db } from "@/lib/db";
import { creditLedger, tables } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import { dailyCeiling } from "./rules";

export async function tellOwners(
  text: { orgId: string; restaurant: { id: string; name: string } },
  why: "no_credits" | "ceiling",
  now: Date,
): Promise<void> {
  const { orgId, restaurant } = text;
  if (why === "no_credits") {
    // Once, and again after the next purchase.
    const [last] = await db
      .select({ id: creditLedger.id })
      .from(creditLedger)
      .where(and(eq(creditLedger.orgId, orgId), eq(creditLedger.unit, "sms"), eq(creditLedger.reason, "purchase")))
      .orderBy(desc(creditLedger.createdAt))
      .limit(1);
    await sendBillingMail(orgId, "sms_empty", last?.id ?? "none");
    return;
  }
  const [{ seats }] = await db
    .select({ seats: sql<number>`coalesce(sum(${tables.maxCapacity}), 0)::int` })
    .from(tables)
    .where(eq(tables.restaurantId, restaurant.id));
  await sendBillingMail(orgId, "sms_limit", `${restaurant.id}:${dateStrInTz(now)}`, {
    restaurantNames: [restaurant.name],
    count: dailyCeiling(seats),
  });
}
