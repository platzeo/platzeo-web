/**
 * The code a guest shows at the door: the id of the sign-up and a MAC over
 * it with a key of the server, nothing else. No name, no event, and nobody
 * can make one up. It stays the same for a sign-up, so an old mail works;
 * whether it still counts is asked in the database (lib/tickets/arrival.ts).
 *
 * The square code holds an address of the admin with the code in it. A phone
 * whose camera reads it opens the page that marks the party, the staff app
 * takes the code out of the address.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { appBaseUrl } from "@/lib/security";

const PREFIX = "PZ1";
/** 96 bits: nobody guesses it, and the square stays coarse enough for a dark door. */
const MAC_BYTES = 12;

function macOf(id: Buffer): Buffer {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  const key = createHmac("sha256", secret).update("platzeo:ticket:v1").digest();
  return createHmac("sha256", key).update(id).digest().subarray(0, MAC_BYTES);
}

/** "PZ1.<id>.<mac>" */
export function ticketCode(signupId: string): string {
  const id = Buffer.from(signupId.replace(/-/g, ""), "hex");
  return [PREFIX, id.toString("base64url"), macOf(id).toString("base64url")].join(".");
}

/** The sign-up of a code, or of an address with one in it. Null: not one of ours. */
export function signupOfCode(read: unknown): string | null {
  if (typeof read !== "string" || read.length > 500) return null;
  const [, encoded, given] = /PZ1\.([\w-]{22})\.([\w-]{16})(?![\w-])/.exec(read) ?? [];
  if (!encoded) return null;
  const id = Buffer.from(encoded, "base64url");
  const mac = Buffer.from(given, "base64url");
  if (id.length !== 16 || mac.length !== MAC_BYTES || !timingSafeEqual(mac, macOf(id))) return null;
  return id.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** The square as a picture, for the mail. */
export const ticketImageUrl = (slug: string, code: string) => `${appBaseUrl()}/api/booking/${slug}/ticket?code=${encodeURIComponent(code)}`;

export const ticketAddress = (code: string) => `${appBaseUrl()}/admin/events/checkin?code=${encodeURIComponent(code)}`;
