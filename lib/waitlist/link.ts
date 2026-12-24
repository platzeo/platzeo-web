/**
 * The link of a waitlist entry: its id plus a MAC with a key of the server,
 * like the link of an event sign-up (lib/manage-links.ts). Nothing is
 * stored, and the link ends with the entry.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { isUuid } from "@/lib/api-errors";
import { appBaseUrl } from "@/lib/security";

function macOf(entryId: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const key = createHmac("sha256", secret).update("platzeo:waitlist-entry:v1").digest();
  return createHmac("sha256", key).update(entryId.toLowerCase()).digest("base64url");
}

export function waitlistToken(entryId: string): string | null {
  const mac = macOf(entryId);
  return mac ? `${entryId}.${mac}` : null;
}

export function waitlistEntryIdFromToken(token: string): string | null {
  const dot = token.indexOf(".");
  const id = dot > 0 ? token.slice(0, dot) : "";
  if (!isUuid(id)) return null;
  const expected = Buffer.from(macOf(id) ?? "");
  const given = Buffer.from(token.slice(dot + 1));
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected) ? id.toLowerCase() : null;
}

/** Absolute link to the page of an entry; the base is never taken from the request. */
export function waitlistUrl(slug: string, entryId: string, ownOrigin: string | null = null): string | null {
  const token = waitlistToken(entryId);
  return token ? `${ownOrigin ?? `${appBaseUrl()}/${slug}`}/manage/waitlist?token=${encodeURIComponent(token)}` : null;
}
