/**
 * The token of a payment page: which payment, what for, until when, and a MAC
 * over the three with a key derived from the server secret. Nothing is
 * stored, so the same link can be made again.
 *
 * What for: the booking, or one collection of a fee, named by its attempt. A
 * link shows and pays what it was made for and nothing else.
 */
import { createHmac, timingSafeEqual } from "crypto";

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `collection`: the attempt a fee is paid with; null: the booking itself. */
export type PaymentLink = { paymentId: string; collection: string | null; until: Date };

function mac(signed: string): Buffer {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  // A key of its own, so a token of this kind is never valid anywhere else.
  const key = createHmac("sha256", secret).update("platzeo:guest-payment:v2").digest();
  return createHmac("sha256", key).update(signed).digest();
}

/** For the booking: while the place is held for it, and a day to look at what became of it. */
export const bookingLink = (payment: { id: string; createdAt: Date; invitedAt?: Date | null; holdUntil?: Date | null }): PaymentLink => ({
  paymentId: payment.id,
  collection: null,
  until: new Date(((payment.invitedAt && payment.holdUntil) || payment.createdAt).getTime() + DAY),
});

/** For one collection: until the guest's time is over, and a day to look at what became of it. */
export const feeLink = (attempt: { id: string; paymentId: string }, guestHasUntil: Date): PaymentLink => ({
  paymentId: attempt.paymentId,
  collection: attempt.id,
  until: new Date(guestHasUntil.getTime() + DAY),
});

export function paymentToken({ paymentId, collection, until }: PaymentLink): string {
  const signed = [paymentId, collection ?? "booking", Math.floor(until.getTime() / 1000)].join(".");
  return `${signed}.${mac(signed).toString("base64url")}`;
}

/** What a token was made for, or null when it is not ours. Whether its time is over is for the caller. */
export function readPaymentToken(token: unknown): PaymentLink | null {
  if (typeof token !== "string") return null;
  const [paymentId, what, until, given, ...rest] = token.split(".");
  if (rest.length > 0 || !given || !UUID.test(paymentId) || (what !== "booking" && !UUID.test(what)) || !/^\d{1,12}$/.test(until)) return null;
  const expected = mac(`${paymentId}.${what}.${until}`);
  const received = Buffer.from(given, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  return { paymentId, collection: what === "booking" ? null : what, until: new Date(Number(until) * 1000) };
}

/** `origin`: where guests find the restaurant (lib/custom-domain/active.ts). */
export function paymentPageUrl(origin: string, link: PaymentLink, lang: string, what?: string): string {
  // `for` is for the title of the page only.
  return `${origin}/pay?token=${encodeURIComponent(paymentToken(link))}&lang=${lang}${link.collection ? "&for=fee" : what === "ticket" ? "&for=ticket" : ""}`;
}
