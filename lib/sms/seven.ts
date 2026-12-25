/**
 * seven.io, the provider of the text messages. Written after
 * docs.seven.io/en/rest-api (sending, signing, webhooks), December 2026.
 *
 * SEVEN_API_KEY         without it nothing of the feature is visible
 * SEVEN_SIGNING_KEY     checks that a delivery report comes from seven.io
 * SEVEN_SENDER_NUMBER   a number booked there, for restaurants that want one
 *                       and for Austria
 * SEVEN_SENDERS_AT      names registered in Austria, separated by commas
 * SEVEN_API_URL         another address, for the tests
 */
import { createHash, createHmac } from "crypto";
import { safeEqual } from "@/lib/security";
import type { SmsCountry } from "./rules";

export const smsConfigured = () => !!process.env.SEVEN_API_KEY;
export const senderNumber = () => process.env.SEVEN_SENDER_NUMBER?.replace(/\D/g, "") || null;

/**
 * The sender for a country, or null when a text must not go there. Since
 * October 2026 Austria blocks names that are not registered, letter by
 * letter, so an unregistered one is replaced by the number.
 */
export function senderIn(country: SmsCountry, name: string, fromNumber: boolean): string | null {
  if (fromNumber && senderNumber()) return senderNumber();
  if (country !== "AT") return name;
  const registered = (process.env.SEVEN_SENDERS_AT ?? "").split(",").map((s) => s.trim());
  return registered.includes(name) ? name : senderNumber();
}

export type SmsMessage = {
  to: string;
  from: string;
  text: string;
  /** Comes back in the delivery report. */
  foreignId: string;
};

export type SmsResult =
  | { state: "accepted"; id: string | null }
  /** No answer, or none that says it did not leave: it may be on its way. */
  | { state: "lost"; error: string }
  /** The same text went to this number within three minutes; this one did not leave. */
  | { state: "duplicate" }
  /** It did not leave and never will. */
  | { state: "refused"; error: string }
  /** It did not leave through no fault of the number: worth another attempt. */
  | { state: "later"; error: string };

/**
 * This number takes no text from us, or this text cannot be sent. 600 and
 * 101 say that sending failed and not how far it got, so they are not tried
 * again either.
 */
const REFUSED = new Set(
  ["101", "201", "202", "301", "305", "308", "309", "401", "403", "406", "407001", "407003", "407004", "600", "603", "802"],
);
/** Our account: no money, a limit, a wrong key, a country that is switched off. */
const OURS = new Set(["407002", "407005", "500", "501", "900", "901", "902", "903"]);
/** The connection was never made, so nothing was sent. */
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/** Hands one text to seven.io and says how it went. Never throws. */
export async function sendSms(message: SmsMessage): Promise<SmsResult> {
  let res: Response;
  try {
    res = await fetch(`${process.env.SEVEN_API_URL || "https://gateway.seven.io"}/api/sms`, {
      method: "POST",
      headers: { "X-Api-Key": process.env.SEVEN_API_KEY ?? "", Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ to: message.to, from: message.from, text: message.text, foreign_id: message.foreignId, label: "platzeo" }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const { name, cause } = (err ?? {}) as { name?: string; cause?: { code?: string } };
    const error = `seven.io ${cause?.code ?? name ?? "no answer"}`;
    return NEVER_CONNECTED.has(cause?.code ?? "") ? { state: "later", error } : { state: "lost", error };
  }
  const answer = (await res.json().catch(() => null)) as
    | number
    | string
    | { success?: string | number; messages?: { id?: string | number | null; success?: boolean; error?: string | number | null }[] }
    | null;
  // Some refusals are the bare code.
  const body = answer && typeof answer === "object" ? answer : { success: answer ?? undefined };
  const sent = body.messages?.[0];
  const code = String((sent && sent.success === false && sent.error) || body.success || `HTTP ${res.status}`);
  const error = `seven.io ${code}`;
  if (code === "100" && sent?.success !== false) return { state: "accepted", id: sent?.id == null ? null : String(sent.id) };
  if (code === "402") return { state: "duplicate" };
  if (REFUSED.has(code)) return { state: "refused", error };
  if (OURS.has(code) || (res.status >= 400 && res.status < 500)) return { state: "later", error };
  return { state: "lost", error };
}

/** Their limit; every repeated report is signed anew. */
const REPORT_MAX_AGE_S = 30;

/**
 * Is this request from seven.io? HMAC-SHA256 over timestamp, nonce, method,
 * address and the MD5 of the body, one per line. `url` is the address the
 * report was registered with, never the one of the request behind the proxy.
 * The nonce is not remembered: the same report twice changes nothing.
 */
export function signedBySeven(request: { headers: Headers; url: string; body: string }, now: Date = new Date()): boolean {
  const key = process.env.SEVEN_SIGNING_KEY;
  const timestamp = request.headers.get("x-timestamp") ?? "";
  const nonce = request.headers.get("x-nonce") ?? "";
  const signature = request.headers.get("x-signature") ?? "";
  if (!key || !nonce || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > REPORT_MAX_AGE_S) return false;
  const md5 = createHash("md5").update(request.body).digest("hex");
  const expected = createHmac("sha256", key).update([timestamp, nonce, "POST", request.url, md5].join("\n")).digest("hex");
  return safeEqual(signature.toLowerCase(), expected);
}
