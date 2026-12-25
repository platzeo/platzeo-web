/** Which texts a restaurant sends (lib/sms/rules.ts), as it is stored. */
import { eq } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { smsSettings } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import { SMS_OFF, type SmsSettings } from "./rules";

export async function loadSmsSettings(restaurantId: string, conn: Database | Tx = db): Promise<SmsSettings> {
  const [row] = await conn
    .select({
      confirmation: smsSettings.confirmation,
      reminder: smsSettings.reminder,
      changes: smsSettings.changes,
      sender: smsSettings.sender,
      fromNumber: smsSettings.fromNumber,
    })
    .from(smsSettings)
    .where(eq(smsSettings.restaurantId, restaurantId))
    .limit(1);
  return row ?? { ...SMS_OFF };
}

export async function saveSmsSettings(tx: Tx, restaurantId: string, next: SmsSettings): Promise<void> {
  const values = { ...next, updatedAt: new Date() };
  await tx
    .insert(smsSettings)
    .values({ restaurantId, ...values })
    .onConflictDoUpdate({ target: smsSettings.restaurantId, set: values });
}
