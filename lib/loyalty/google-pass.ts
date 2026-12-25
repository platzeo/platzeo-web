import crypto from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { unitPlural } from "./units";

/**
 * Google Wallet Loyalty helper.
 *
 * Pure REST plumbing - no DB imports. Caller persists class/object IDs.
 *
 * Env:
 *   GOOGLE_WALLET_ISSUER_ID                numeric string from Google Pay Business Console
 *   GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL    service account client_email
 *   GOOGLE_WALLET_SERVICE_ACCOUNT_KEY      service account private_key (PEM, \n-escaped)
 *   GOOGLE_WALLET_ORIGIN                   https origin used in the save JWT
 *
 * Credentials are read inline from env so no filesystem access is needed at
 * runtime - this also keeps Turbopack's NFT from over-tracing the project.
 *
 * Import-time safe: nothing throws until a helper is actually called.
 */

const WALLET_API = "https://walletobjects.googleapis.com/walletobjects/v1";
const WALLET_SCOPES = ["https://www.googleapis.com/auth/wallet_object.issuer"];
const SAVE_URL_PREFIX = "https://pay.google.com/gp/v/save/";

export interface GoogleClassInput {
  programId: string;
  slug: string;
  restaurantName: string;
  primaryColor: string; // hex
  logoUrl: string | null;
  rewardTitle: string;
  rewardDescription: string | null;
  terms: string | null;
}

export interface GoogleObjectInput {
  classId: string;
  cardId: string;
  cardNumber: string;
  qrToken: string;
  guestName: string;
  mode: "stamp" | "points";
  stampsRequired: number;
  stampCount: number;
  pointsBalance: number;
  rewardTitle: string;
  status: "active" | "blocked" | "expired";
  expiresAt: Date | null;
  unitNameSingular: string | null;
  unitNamePlural: string | null;
}

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  // other fields ignored
}

// --- Config ------------------------------------------------------------

function readEnv(name: string): string | undefined {
  const v = process.env[name];
  if (!v) return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function getIssuerId(): string {
  const v = readEnv("GOOGLE_WALLET_ISSUER_ID");
  if (!v) {
    throw new Error("Google Wallet not configured: GOOGLE_WALLET_ISSUER_ID is missing");
  }
  return v;
}

function getOrigin(): string {
  return readEnv("GOOGLE_WALLET_ORIGIN") ?? "https://platzeo.de";
}

// Private keys stored in .env often escape newlines as literal "\n". Restore
// them so the PEM parses cleanly. Also strip surrounding quotes that some
// dotenv loaders leave in place.
function normalizePrivateKey(raw: string): string {
  let s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s.replace(/\\n/g, "\n");
}

let cachedKey: ServiceAccountKey | null = null;
let cachedKeyFingerprint: string | null = null;

function loadServiceAccountKey(): ServiceAccountKey {
  const email = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL");
  const rawKey = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_KEY");
  if (!email) {
    throw new Error(
      "Google Wallet not configured: GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL is missing"
    );
  }
  if (!rawKey) {
    throw new Error(
      "Google Wallet not configured: GOOGLE_WALLET_SERVICE_ACCOUNT_KEY is missing"
    );
  }

  const fingerprint = `${email}::${rawKey}`;
  if (cachedKey && cachedKeyFingerprint === fingerprint) return cachedKey;

  const privateKey = normalizePrivateKey(rawKey);
  if (!privateKey.includes("BEGIN") || !privateKey.includes("PRIVATE KEY")) {
    throw new Error(
      "Google Wallet not configured: GOOGLE_WALLET_SERVICE_ACCOUNT_KEY does not look like a PEM private key"
    );
  }

  cachedKey = { client_email: email, private_key: privateKey };
  cachedKeyFingerprint = fingerprint;
  return cachedKey;
}

let cachedAuth: GoogleAuth | null = null;
let cachedAuthFingerprint: string | null = null;

function getAuth(): GoogleAuth {
  const key = loadServiceAccountKey();
  const fingerprint = `${key.client_email}::${key.private_key}`;
  if (cachedAuth && cachedAuthFingerprint === fingerprint) return cachedAuth;
  cachedAuth = new GoogleAuth({
    credentials: {
      client_email: key.client_email,
      private_key: key.private_key,
    },
    scopes: WALLET_SCOPES,
  });
  cachedAuthFingerprint = fingerprint;
  return cachedAuth;
}

export function isGoogleWalletConfigured(): boolean {
  const issuer = readEnv("GOOGLE_WALLET_ISSUER_ID");
  const email = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL");
  const key = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_KEY");
  return Boolean(issuer && email && key);
}

// --- ID helpers --------------------------------------------------------

function sanitizeSuffix(raw: string): string {
  // Google requires [A-Za-z0-9._-]; lowercase is fine. Strip anything else.
  return raw.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64);
}

function buildClassId(slug: string): string {
  const issuer = getIssuerId();
  const suffix = sanitizeSuffix(`platzeo_${slug.toLowerCase()}`);
  return `${issuer}.${suffix}`;
}

function buildObjectId(cardId: string): string {
  const issuer = getIssuerId();
  const suffix = sanitizeSuffix(`card_${cardId.replace(/-/g, "")}`);
  return `${issuer}.${suffix}`;
}

// --- HTTP --------------------------------------------------------------

interface FetchOpts {
  method: "GET" | "POST" | "PATCH" | "PUT";
  path: string;
  body?: unknown;
  // If true, a 404 response is returned as null instead of throwing.
  allow404?: boolean;
}

async function walletFetch<T>(opts: FetchOpts): Promise<T | null> {
  const auth = getAuth();
  let token: string | null | undefined;
  try {
    const client = await auth.getClient();
    const res = await client.getAccessToken();
    token = typeof res === "string" ? res : res?.token;
  } catch (err) {
    throw new Error(
      `Google Wallet auth failed: ${(err as Error).message ?? String(err)}`
    );
  }
  if (!token) {
    throw new Error("Google Wallet auth failed: no access token returned");
  }

  const url = `${WALLET_API}${opts.path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(url, { method: opts.method, headers, body, signal: AbortSignal.timeout(10_000) });

  if (opts.allow404 && response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Google Wallet ${response.status} on ${opts.method} ${opts.path}: ${text || response.statusText}`
      );
    }
    throw new Error(
      `Google Wallet ${response.status} on ${opts.method} ${opts.path}: ${text || response.statusText}`
    );
  }

  // 200 with body
  const text = await response.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

// --- Class / Object payload builders -----------------------------------

function buildLoyaltyClassPayload(classId: string, input: GoogleClassInput): Record<string, unknown> {
  const bodyParts: string[] = [];
  if (input.rewardDescription?.trim()) bodyParts.push(input.rewardDescription.trim());
  if (input.terms?.trim()) bodyParts.push(input.terms.trim());
  const textBody = bodyParts.join("\n\n");

  const payload: Record<string, unknown> = {
    id: classId,
    issuerName: "platzeo",
    programName: input.restaurantName,
    reviewStatus: "underReview",
    hexBackgroundColor: normalizeHex(input.primaryColor),
    textModulesData: [
      {
        id: "reward",
        header: input.rewardTitle,
        body: textBody || input.rewardTitle,
      },
    ],
  };

  // Google refuses a loyalty class without a logo, so there always is one.
  payload.programLogo = {
    sourceUri: { uri: walletLogoUrl(input.logoUrl) },
    contentDescription: {
      defaultValue: { language: "de-DE", value: input.restaurantName },
    },
  };

  return payload;
}

/**
 * The logo Google fetches for a class: the restaurant's own when it is a PNG
 * or JPEG (uploads are stored as paths, so they get the site's address in
 * front), otherwise the Platzeo icon. Google only fetches https addresses.
 */
export function walletLogoUrl(logoUrl: string | null): string {
  const site = (process.env.AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "https://www.platzeo.de").replace(/\/+$/, "");
  const fallback = `${site}/icon-512.png`;
  const raw = logoUrl?.trim();
  if (!raw) return fallback;
  let url: URL;
  try {
    url = new URL(raw, `${site}/`);
  } catch {
    return fallback;
  }
  if (url.protocol !== "https:" || !/\.(png|jpe?g)$/i.test(url.pathname)) return fallback;
  return url.toString();
}

function normalizeHex(hex: string): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return `#${trimmed.toLowerCase()}`;
  // Fallback - brand-ish neutral.
  return "#111111";
}

/**
 * Google object state mirrors the card status: blocked cards are INACTIVE
 * (greyed out, still in the wallet), expired cards (by status or by date)
 * are EXPIRED.
 */
function objectState(input: GoogleObjectInput): "ACTIVE" | "INACTIVE" | "EXPIRED" {
  if (input.status === "expired") return "EXPIRED";
  if (input.status === "blocked") return "INACTIVE";
  if (input.expiresAt && input.expiresAt.getTime() < Date.now()) return "EXPIRED";
  return "ACTIVE";
}

function buildLoyaltyObjectPayload(
  objectId: string,
  input: GoogleObjectInput
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: objectId,
    classId: input.classId,
    state: objectState(input),
    accountId: input.cardNumber,
    accountName: input.guestName,
    barcode: {
      type: "QR_CODE",
      value: input.qrToken,
      alternateText: input.cardNumber,
    },
  };

  // Let Google expire the pass on its own once the card's validity ends.
  if (input.expiresAt) {
    payload.validTimeInterval = {
      end: { date: input.expiresAt.toISOString() },
    };
  }

  const unit = unitPlural(input);
  if (input.mode === "points") {
    payload.loyaltyPoints = {
      balance: { int: input.pointsBalance },
      label: unit,
    };
  } else {
    payload.textModulesData = [
      {
        id: "progress",
        header: unit,
        body: `${input.stampCount} / ${input.stampsRequired}`,
      },
      {
        id: "reward",
        header: "Belohnung",
        body: input.rewardTitle,
      },
    ];
  }

  return payload;
}

// --- Public API --------------------------------------------------------

export async function upsertLoyaltyClass(input: GoogleClassInput): Promise<string> {
  const classId = buildClassId(input.slug);
  const payload = buildLoyaltyClassPayload(classId, input);

  const existing = await walletFetch<Record<string, unknown>>({
    method: "GET",
    path: `/loyaltyClass/${encodeURIComponent(classId)}`,
    allow404: true,
  });

  if (existing === null) {
    await walletFetch({
      method: "POST",
      path: "/loyaltyClass",
      body: payload,
    });
  } else {
    // Don't re-send reviewStatus on update - it would re-trigger review churn.
    const patch = { ...payload };
    delete patch.reviewStatus;
    await walletFetch({
      method: "PATCH",
      path: `/loyaltyClass/${encodeURIComponent(classId)}`,
      body: patch,
    });
  }

  return classId;
}

export async function upsertLoyaltyObject(input: GoogleObjectInput): Promise<string> {
  const objectId = buildObjectId(input.cardId);
  const payload = buildLoyaltyObjectPayload(objectId, input);

  const existing = await walletFetch<Record<string, unknown>>({
    method: "GET",
    path: `/loyaltyObject/${encodeURIComponent(objectId)}`,
    allow404: true,
  });

  if (existing === null) {
    await walletFetch({
      method: "POST",
      path: "/loyaltyObject",
      body: payload,
    });
  } else {
    await walletFetch({
      method: "PATCH",
      path: `/loyaltyObject/${encodeURIComponent(objectId)}`,
      body: payload,
    });
  }

  return objectId;
}

/** The pass of a deleted card: greyed out and without the guest's name. Fine when Google does not have it any more. */
export async function emptyLoyaltyObject(objectId: string): Promise<void> {
  await walletFetch({
    method: "PATCH",
    path: `/loyaltyObject/${encodeURIComponent(objectId)}`,
    body: { state: "INACTIVE", accountName: "" },
    allow404: true,
  });
}

// --- Save JWT ----------------------------------------------------------

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function buildSaveUrl(objectId: string, classId: string): Promise<string> {
  const key = loadServiceAccountKey();
  const origin = getOrigin();

  const header = { alg: "RS256", typ: "JWT" };
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = {
    iss: key.client_email,
    aud: "google",
    typ: "savetowallet",
    iat: nowSec,
    payload: {
      loyaltyObjects: [{ id: objectId, classId }],
    },
    origins: [origin],
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedClaims = base64UrlEncode(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedClaims}`;

  let signature: Buffer;
  try {
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signingInput);
    signer.end();
    signature = signer.sign(key.private_key);
  } catch (err) {
    throw new Error(
      `Google Wallet save JWT signing failed: ${(err as Error).message ?? String(err)}`
    );
  }

  const jwt = `${signingInput}.${base64UrlEncode(signature)}`;
  return `${SAVE_URL_PREFIX}${jwt}`;
}
