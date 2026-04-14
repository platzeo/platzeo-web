import { db } from "@/lib/db";
import { oauthClients } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * Upserts the default WordPress plugin OAuth client.
 * Call this during app startup or as part of a seed script.
 */
export async function ensureWordPressClient() {
  const clientId = "wordpress-plugin";

  const [existing] = await db
    .select()
    .from(oauthClients)
    .where(eq(oauthClients.clientId, clientId))
    .limit(1);

  if (existing) {
    // Update name/redirectUris if needed
    await db
      .update(oauthClients)
      .set({
        name: "platzeo WordPress Plugin",
        // Wildcard — validated at authorize time to require admin-post.php
        redirectUris: ["*"],
      })
      .where(eq(oauthClients.clientId, clientId));
    return existing;
  }

  const [created] = await db
    .insert(oauthClients)
    .values({
      clientId,
      name: "platzeo WordPress Plugin",
      redirectUris: ["*"],
    })
    .returning();

  return created;
}
