/**
 * A token for a link that is about one row: its id plus a MAC with a key of
 * the server. Nothing is stored. `purpose` gives every kind of link a key of
 * its own, so a token is never valid for another kind.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { isUuid } from "@/lib/api-errors";

export function signedId(purpose: string) {
  const macOf = (id: string): string | null => {
    const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
    if (!secret) return null;
    const key = createHmac("sha256", secret).update(`platzeo:${purpose}`).digest();
    return createHmac("sha256", key).update(id.toLowerCase()).digest("base64url");
  };
  return {
    /** Null without a server secret. */
    token(id: string): string | null {
      const mac = macOf(id);
      return mac && `${id.toLowerCase()}.${mac}`;
    },
    /** The id a token was issued for, or null when it is not ours. */
    idOf(token: string): string | null {
      const dot = token.indexOf(".");
      const id = dot > 0 ? token.slice(0, dot) : "";
      if (!isUuid(id)) return null;
      const expected = Buffer.from(macOf(id) ?? "");
      const given = Buffer.from(token.slice(dot + 1));
      return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected) ? id.toLowerCase() : null;
    },
  };
}
