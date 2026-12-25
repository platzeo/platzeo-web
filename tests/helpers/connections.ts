/** A connected newsletter service, as far as the booking form is concerned (its key opens nothing). */
import { db, schema } from "./db";

export async function connectNewsletter(restaurantId: string): Promise<void> {
  await db.insert(schema.connections).values({ restaurantId, kind: "brevo", settings: { list: "7", template: "3" } });
}
