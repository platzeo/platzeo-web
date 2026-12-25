import fs from "node:fs";
import path from "node:path";
import http2 from "node:http2";
import { db } from "@/lib/db";
import {
  loyaltyAppleDeviceRegistrations,
  loyaltyCards,
} from "@/lib/db/schema";
import { eq, inArray } from "drizzle-orm";
import { isGoogleWalletConfigured } from "./google-pass";
import { syncGoogleWallet } from "./issuance";

/**
 * APNs client for PassKit updates.
 *
 * Sends an empty-payload push to all devices registered for a card. The pass
 * type certificate (same pass.pem used by the .pkpass signer) is authorized
 * by Apple to push to the passTypeIdentifier topic, so we reuse it as the
 * client cert in the TLS handshake.
 *
 * HTTP/2 session is lazy-created and cached at module scope; Apple drops idle
 * sessions after a minute or two, so we transparently re-open on send failure.
 */

const APNS_HOST =
  process.env.APPLE_APNS_HOST?.trim() || "api.push.apple.com";
const APNS_PORT = Number(process.env.APPLE_APNS_PORT || 443);

interface ApnsCerts {
  cert: Buffer;
  key: Buffer;
  passphrase: string | undefined;
}

let cachedCerts: ApnsCerts | null = null;

function loadCerts(): ApnsCerts {
  if (cachedCerts) return cachedCerts;

  const certDir = process.env.APPLE_WALLET_CERT_DIR;
  if (!certDir) throw new Error("APPLE_WALLET_CERT_DIR not set");

  const certFile = process.env.APPLE_WALLET_SIGNER_CERT || "pass.pem";
  const keyFile =
    process.env.APPLE_WALLET_SIGNER_KEY || findFirstKeyFile(certDir);
  const passphrase =
    process.env.APPLE_WALLET_KEY_PASSPHRASE ??
    process.env.APPLE_WALLET_SIGNER_KEY_PASSPHRASE;

  cachedCerts = {
    cert: fs.readFileSync(path.join(certDir, certFile)),
    key: fs.readFileSync(path.join(certDir, keyFile)),
    passphrase: passphrase && passphrase.length > 0 ? passphrase : undefined,
  };
  return cachedCerts;
}

function findFirstKeyFile(certDir: string): string {
  const entries = fs.readdirSync(certDir);
  const keyFile = entries.find((f) => f.toLowerCase().endsWith(".key"));
  if (!keyFile) throw new Error(`No .key file found in ${certDir}`);
  return keyFile;
}

let session: http2.ClientHttp2Session | null = null;

function getSession(): http2.ClientHttp2Session {
  if (session && !session.closed && !session.destroyed) return session;

  const certs = loadCerts();
  session = http2.connect(`https://${APNS_HOST}:${APNS_PORT}`, {
    cert: certs.cert,
    key: certs.key,
    passphrase: certs.passphrase,
  });
  session.on("error", (err) => {
    console.error("[apns] session error:", err);
  });
  session.on("close", () => {
    session = null;
  });
  return session;
}

interface PushResult {
  pushToken: string;
  status: number;
  reason?: string;
}

async function sendOne(pushToken: string, passTypeIdentifier: string): Promise<PushResult> {
  return new Promise((resolve) => {
    let client: http2.ClientHttp2Session;
    try {
      client = getSession();
    } catch (err) {
      resolve({ pushToken, status: 0, reason: (err as Error).message });
      return;
    }

    const headers: http2.OutgoingHttpHeaders = {
      ":method": "POST",
      ":path": `/3/device/${pushToken}`,
      "apns-topic": passTypeIdentifier,
      "apns-push-type": "background",
      "apns-priority": "5",
      "content-type": "application/json",
    };

    const stream = client.request(headers);
    let status = 0;
    let body = "";

    stream.setEncoding("utf8");
    stream.on("response", (resp) => {
      status = Number(resp[":status"] ?? 0);
    });
    stream.on("data", (chunk) => {
      body += chunk;
    });
    stream.on("end", () => {
      if (status === 200) {
        resolve({ pushToken, status });
      } else {
        let reason: string | undefined;
        try {
          reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined;
        } catch {
          reason = body;
        }
        resolve({ pushToken, status, reason });
      }
    });
    stream.on("error", (err) => {
      resolve({ pushToken, status: 0, reason: err.message });
    });

    // Empty payload is the PassKit convention - Apple Wallet will then pull
    // the updated pass via GET /v1/passes/{type}/{serial}.
    stream.end("{}");
  });
}

const APNS_ANSWER_MS = 10_000;
const isDead = (r: PushResult) => r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered";

/** One push for the pass of a deleted card. "gone": the phone has the pass no more. Never throws. */
export async function sendPassPush(pushToken: string, passTypeIdentifier: string): Promise<"sent" | "gone" | "failed"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<PushResult>((resolve) => {
    timer = setTimeout(() => resolve({ pushToken, status: 0, reason: "no answer" }), APNS_ANSWER_MS);
  });
  const result = await Promise.race([sendOne(pushToken, passTypeIdentifier), late]);
  clearTimeout(timer);
  if (result.status === 200) return "sent";
  if (isDead(result)) return "gone";
  console.warn("[apns] push for a deleted card failed", { status: result.status });
  return "failed";
}

/**
 * Notify every device registered for `cardId` that the pass has changed.
 * Fire-and-forget safe: failures are logged; never throws.
 *
 * Removes registrations whose push tokens Apple has rejected as dead
 * (status 410 or "BadDeviceToken") so we don't keep spamming them.
 */
export async function notifyApplePassUpdate(cardId: string): Promise<void> {
  if (!process.env.APPLE_WALLET_CERT_DIR) return;

  try {
    const registrations = await db
      .select({
        id: loyaltyAppleDeviceRegistrations.id,
        pushToken: loyaltyAppleDeviceRegistrations.pushToken,
        passTypeIdentifier: loyaltyAppleDeviceRegistrations.passTypeIdentifier,
      })
      .from(loyaltyAppleDeviceRegistrations)
      .where(eq(loyaltyAppleDeviceRegistrations.cardId, cardId));
    if (registrations.length === 0) return;

    const results = await Promise.all(
      registrations.map((r) => sendOne(r.pushToken, r.passTypeIdentifier)),
    );

    const deadRegIds: string[] = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      const reg = registrations[i];
      if (r.status === 200) continue;
      if (isDead(r)) {
        deadRegIds.push(reg.id);
      }
      console.warn("[apns] push failed", {
        cardId,
        status: r.status,
        reason: r.reason,
      });
    }
    if (deadRegIds.length) {
      await db
        .delete(loyaltyAppleDeviceRegistrations)
        .where(inArray(loyaltyAppleDeviceRegistrations.id, deadRegIds));
    }
  } catch (err) {
    console.error("[apns] notifyApplePassUpdate failed:", err);
  }
}

/**
 * Single "after write" hook for loyalty cards: bump updatedAt (the Apple
 * web service uses it as the change tag), push to registered Apple devices
 * and re-sync the Google Wallet object (balance + state) of a card the guest
 * has added to Google Wallet. A card that is not at Google stays away from
 * it (MF-01). Call after any balance or status change. Never throws.
 */
export async function markCardUpdatedAndNotify(cardId: string): Promise<void> {
  try {
    await db
      .update(loyaltyCards)
      .set({ updatedAt: new Date() })
      .where(eq(loyaltyCards.id, cardId));
  } catch (err) {
    console.error("[loyalty] markCardUpdatedAndNotify: updatedAt bump failed:", err);
  }
  void notifyApplePassUpdate(cardId);
  if (isGoogleWalletConfigured()) {
    void syncGoogleWallet(cardId, { onlyIfSaved: true }).catch((err) => {
      console.error("[loyalty] Google Wallet sync failed:", err);
    });
  }
}
