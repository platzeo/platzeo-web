/**
 * A complete Impressum for tests (M-015): going live needs one, so a test
 * that takes a restaurant online gives it these facts first.
 */
import { eq } from "drizzle-orm";
import type { ImpressumData } from "@/lib/legal/impressum";
import { db, schema } from "./db";

export const COMPLETE_IMPRESSUM: ImpressumData = {
  legalName: "Maria Muster",
  legalForm: "einzelunternehmen",
  street: "Hauptstraße 1",
  postalCode: "31134",
  city: "Hildesheim",
  phone: "+49 5121 123456",
  email: "kontakt@muster.example",
};

/** Writes the complete Impressum straight to the row. */
export async function giveImpressum(restaurantId: string, data: ImpressumData = COMPLETE_IMPRESSUM): Promise<void> {
  await db.update(schema.restaurants).set({ impressum: data }).where(eq(schema.restaurants.id, restaurantId));
}
