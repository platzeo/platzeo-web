import crypto from "node:crypto";
import fs from "node:fs";
import { GoogleAuth } from "google-auth-library";

/**
 * Google Wallet Loyalty helper.
 *
 * Pure REST plumbing — no DB imports. Caller persists class/object IDs.
 *
 * Env:
 *   GOOGLE_WALLET_ISSUER_ID                numeric string from Google Pay Business Console
 *   GOOGLE_WALLET_SERVICE_ACCOUNT_JSON     absolute path to SA key JSON
 *   GOOGLE_WALLET_ORIGIN                   https origin used in the save JWT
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

function getServiceAccountPath(): string {
  const v = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_JSON");
  if (!v) {
    throw new Error(
      "Google Wallet not configured: GOOGLE_WALLET_SERVICE_ACCOUNT_JSON is missing"
    );
  }
  return v;
}

function getOrigin(): string {
  return readEnv("GOOGLE_WALLET_ORIGIN") ?? "https://platzeo.de";
}

let cachedKey: ServiceAccountKey | null = null;
let cachedKeyPath: string | null = null;

function loadServiceAccountKey(): ServiceAccountKey {
  const path = getServiceAccountPath();
  if (cachedKey && cachedKeyPath === path) return cachedKey;

  let raw: string;
  try {
    raw = fs.readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(
      `Google Wallet not configured: cannot read service account JSON at ${path}: ${(err as Error).message}`
    );
  }

  let parsed: Partial<ServiceAccountKey>;
  try {
    parsed = JSON.parse(raw) as Partial<ServiceAccountKey>;
  } catch (err) {
    throw new Error(
      `Google Wallet not configured: service account JSON is not valid JSON: ${(err as Error).message}`
    );
  }

  if (!parsed.client_email || !parsed.private_key) {
    throw new Error(
      "Google Wallet not configured: service account JSON is missing client_email or private_key"
    );
  }

  cachedKey = { client_email: parsed.client_email, private_key: parsed.private_key };
  cachedKeyPath = path;
  return cachedKey;
}

let cachedAuth: GoogleAuth | null = null;
let cachedAuthPath: string | null = null;

function getAuth(): GoogleAuth {
  const path = getServiceAccountPath();
  if (cachedAuth && cachedAuthPath === path) return cachedAuth;
  cachedAuth = new GoogleAuth({
    keyFile: path,
    scopes: WALLET_SCOPES,
  });
  cachedAuthPath = path;
  return cachedAuth;
}

export function isGoogleWalletConfigured(): boolean {
  try {
    const issuer = readEnv("GOOGLE_WALLET_ISSUER_ID");
    const path = readEnv("GOOGLE_WALLET_SERVICE_ACCOUNT_JSON");
    if (!issuer || !path) return false;
    if (!fs.existsSync(path)) return false;
    // Try a cheap read so obviously bad files report as unconfigured.
    fs.accessSync(path, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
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

  const response = await fetch(url, { method: opts.method, headers, body });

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

  if (input.logoUrl) {
    payload.programLogo = {
      sourceUri: { uri: input.logoUrl },
      contentDescription: {
        defaultValue: { language: "de-DE", value: input.restaurantName },
      },
    };
  }

  return payload;
}

function normalizeHex(hex: string): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return `#${trimmed.toLowerCase()}`;
  // Fallback — brand-ish neutral.
  return "#111111";
}

function buildLoyaltyObjectPayload(
  objectId: string,
  input: GoogleObjectInput
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: objectId,
    classId: input.classId,
    state: "ACTIVE",
    accountId: input.cardNumber,
    accountName: input.guestName,
    barcode: {
      type: "QR_CODE",
      value: input.qrToken,
      alternateText: input.cardNumber,
    },
  };

  if (input.mode === "points") {
    payload.loyaltyPoints = {
      balance: { int: input.pointsBalance },
      label: "Punkte",
    };
  } else {
    payload.textModulesData = [
      {
        id: "progress",
        header: "Stempel",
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
    // Don't re-send reviewStatus on update — it would re-trigger review churn.
    const { reviewStatus: _rs, ...patch } = payload;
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

export async function patchLoyaltyObject(
  objectId: string,
  patch: Record<string, unknown>
): Promise<void> {
  await walletFetch({
    method: "PATCH",
    path: `/loyaltyObject/${encodeURIComponent(objectId)}`,
    body: patch,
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
