/**
 * Two-factor logins of test accounts. The secret is written the way the app
 * stores it, encrypted under the test server's TWO_FACTOR_KEY, so the codes
 * go through the real check.
 */
import { eq } from "drizzle-orm";
import { LOCAL_TWO_FACTOR_KEY } from "../../scripts/local-keys.mjs";
import { decryptSecret, encryptSecret } from "@/lib/two-factor/key";
import { newTotpSecret, totpCode, totpStep } from "@/lib/two-factor/totp";
import { db, schema } from "./db";

const KEY = Buffer.from(LOCAL_TWO_FACTOR_KEY, "base64");

/** Switches the two-factor login on, as the setup leaves it. Returns the secret. */
export async function giveTwoFactor(userId: string): Promise<Buffer> {
  const secret = newTotpSecret();
  await db
    .insert(schema.userTwoFactor)
    .values({ userId, secret: encryptSecret(secret, userId, KEY), enabledAt: new Date() });
  return secret;
}

export async function secretOf(userId: string): Promise<Buffer> {
  const [row] = await db.select().from(schema.userTwoFactor).where(eq(schema.userTwoFactor.userId, userId));
  const secret = row ? decryptSecret(row.secret, userId, KEY) : null;
  if (!secret) throw new Error(`The account ${userId} has no two-factor login.`);
  return secret;
}

/**
 * A code the server accepts now. Forgets the last used one first: a code
 * works once, and a test that signs in twice would have to wait half a
 * minute for the next.
 */
export async function freshCode(email: string): Promise<string> {
  const [user] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
  if (!user) throw new Error(`There is no account ${email}.`);
  await db.update(schema.userTwoFactor).set({ lastStep: null }).where(eq(schema.userTwoFactor.userId, user.id));
  return totpCode(await secretOf(user.id), totpStep());
}
