/** The restaurant's own texts for the mails to its guests, as they are stored. */
import { and, eq } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { guestMailTexts } from "@/lib/db/schema";
import type { Tx } from "@/lib/events";
import type { OwnTextLang, OwnTextMail, OwnTexts } from "./rules";

export type StoredOwnText = OwnTexts & { mail: OwnTextMail; lang: OwnTextLang };

export function loadOwnTexts(restaurantId: string, conn: Database | Tx = db): Promise<StoredOwnText[]> {
  return conn
    .select({
      mail: guestMailTexts.mail,
      lang: guestMailTexts.lang,
      above: guestMailTexts.above,
      below: guestMailTexts.below,
    })
    .from(guestMailTexts)
    .where(eq(guestMailTexts.restaurantId, restaurantId));
}

const which = (restaurantId: string, mail: OwnTextMail, lang: OwnTextLang) =>
  and(eq(guestMailTexts.restaurantId, restaurantId), eq(guestMailTexts.mail, mail), eq(guestMailTexts.lang, lang));

/** For the mail that is being built. */
export async function ownTextsFor(restaurantId: string, mail: OwnTextMail, lang: OwnTextLang): Promise<OwnTexts | undefined> {
  const [row] = await db
    .select({ above: guestMailTexts.above, below: guestMailTexts.below })
    .from(guestMailTexts)
    .where(which(restaurantId, mail, lang))
    .limit(1);
  return row;
}

/** Stores both texts; without any the mail is Platzeo's again. */
export async function saveOwnTexts(tx: Tx, restaurantId: string, text: StoredOwnText): Promise<void> {
  const { mail, lang, above, below } = text;
  if (!above && !below) {
    await tx.delete(guestMailTexts).where(which(restaurantId, mail, lang));
    return;
  }
  const values = { above, below, updatedAt: new Date() };
  await tx
    .insert(guestMailTexts)
    .values({ restaurantId, mail, lang, ...values })
    .onConflictDoUpdate({ target: [guestMailTexts.restaurantId, guestMailTexts.mail, guestMailTexts.lang], set: values });
}
