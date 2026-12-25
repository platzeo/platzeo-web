import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { PKPass } from "passkit-generator";
import { unitPlural } from "./units";

/**
 * Apple Wallet pass generator for the restaurant loyalty program.
 *
 * Server-only. Reads signing certificates from disk once at module load
 * (paths supplied via env). Emits a signed .pkpass as a Buffer.
 *
 * Note: pass update web service endpoints live under
 *   `${webServiceBaseUrl}/api/loyalty/apple-webservice/v1/...`
 * but the `webServiceURL` field baked into the pass points at the base
 * (`.../apple-webservice`) — Apple Wallet appends `/v1/...` itself.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ApplePassInput {
  card: {
    id: string;
    cardNumber: string;
    qrToken: string;
    stampCount: number;
    pointsBalance: number;
    redeemedCount: number;
    appleSerialNumber: string;
    expiresAt: Date | null;
  };
  program: {
    mode: "stamp" | "points";
    stampsRequired: number;
    rewardTitle: string;
    rewardDescription: string | null;
    terms: string | null;
    primaryColor: string | null;
    slug: string;
    unitNameSingular: string | null;
    unitNamePlural: string | null;
  };
  restaurant: {
    name: string;
    phone: string;
    address: string;
    primaryColor: string;
  };
  guest: { firstName: string; lastName: string };
  /** e.g. "https://platzeo.de" - used for pass updates (phase-2). */
  webServiceBaseUrl: string;
  /** Random token stored alongside the card for pass-update auth. */
  authenticationToken: string;
}

// ─── Certificate loading (cached at module scope) ───────────────────────────

interface LoadedCerts {
  signerCert: Buffer;
  signerKey: Buffer;
  signerKeyPassphrase: string | undefined;
  wwdr: Buffer;
  passTypeIdentifier: string;
  teamIdentifier: string;
}

let cachedCerts: LoadedCerts | null = null;

function loadCerts(): LoadedCerts {
  if (cachedCerts) return cachedCerts;

  const certDir = requireEnv("APPLE_WALLET_CERT_DIR");
  const signerCertFile = process.env.APPLE_WALLET_SIGNER_CERT || "pass.pem";
  const wwdrFile = process.env.APPLE_WALLET_WWDR_CERT || "AppleWWDRCAG4.pem";
  const signerKeyFile =
    process.env.APPLE_WALLET_SIGNER_KEY || findFirstKeyFile(certDir);
  const passTypeIdentifier = requireEnv("APPLE_WALLET_PASS_TYPE_ID");
  const teamIdentifier = requireEnv("APPLE_WALLET_TEAM_ID");

  const passphrase =
    process.env.APPLE_WALLET_KEY_PASSPHRASE ??
    process.env.APPLE_WALLET_SIGNER_KEY_PASSPHRASE;

  cachedCerts = {
    signerCert: fs.readFileSync(path.join(certDir, signerCertFile)),
    signerKey: fs.readFileSync(path.join(certDir, signerKeyFile)),
    signerKeyPassphrase: passphrase && passphrase.length > 0 ? passphrase : undefined,
    wwdr: fs.readFileSync(path.join(certDir, wwdrFile)),
    passTypeIdentifier,
    teamIdentifier,
  };
  return cachedCerts;
}

function findFirstKeyFile(certDir: string): string {
  const entries = fs.readdirSync(certDir);
  const keyFile = entries.find((f) => f.toLowerCase().endsWith(".key"));
  if (!keyFile) {
    throw new Error(
      `No .key file found in ${certDir}. Set APPLE_WALLET_SIGNER_KEY to the filename.`,
    );
  }
  return keyFile;
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.length === 0) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v;
}

// ─── Placeholder pass image assets ──────────────────────────────────────────
// Tiny 1×1 transparent PNGs. Apple accepts these for dev; branding logos come
// later (when we fetch restaurant.logoUrl). See
// public/loyalty/pass-assets/generate-placeholders.mjs for a sharp-based
// regenerator that produces properly sized 29×29 / 58×58 / 160×50 / 320×100
// PNGs on disk if desired.

const TRANSPARENT_PNG_1x1_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function placeholderPng(): Buffer {
  return Buffer.from(TRANSPARENT_PNG_1x1_B64, "base64");
}

// ─── Colour utilities ───────────────────────────────────────────────────────

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Parse #rgb, #rrggbb, or rgb(r,g,b). Returns null if unrecognised. */
function parseColor(raw: string | null | undefined): Rgb | null {
  if (!raw) return null;
  const s = raw.trim();

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split("")
        .map((c) => c + c)
        .join("");
    }
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }

  const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(s);
  if (rgbMatch) {
    return {
      r: clamp255(parseInt(rgbMatch[1], 10)),
      g: clamp255(parseInt(rgbMatch[2], 10)),
      b: clamp255(parseInt(rgbMatch[3], 10)),
    };
  }

  return null;
}

function clamp255(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbString(c: Rgb): string {
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

/** sRGB relative luminance (0–1). Simple gamma-free approximation is fine here. */
function luminance(c: Rgb): number {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const NEAR_BLACK: Rgb = { r: 32, g: 32, b: 32 };
const FALLBACK_BG: Rgb = { r: 30, g: 30, b: 30 }; // dark neutral

// ─── Formatters ─────────────────────────────────────────────────────────────

function formatDateDE(d: Date): string {
  // DD.MM.YYYY - Apple will render the raw string; we don't use Pass dateStyle
  // here because we want an explicit Gültig-bis label without TZ juggling.
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = d.getUTCFullYear();
  return `${day}.${month}.${year}`;
}

// ─── The pass of a deleted card ─────────────────────────────────────────────

/**
 * What replaces the pass of a deleted card on the phone: void, without name,
 * number, balance and code. Without a web service address the phone does not
 * ask for it again.
 */
export async function generateEmptyApplePass(serialNumber: string): Promise<Buffer> {
  const certs = loadCerts();
  return signedPass({
    formatVersion: 1,
    passTypeIdentifier: certs.passTypeIdentifier,
    teamIdentifier: certs.teamIdentifier,
    organizationName: "platzeo",
    serialNumber,
    description: "Treuekarte",
    logoText: "Treuekarte",
    voided: true,
    backgroundColor: rgbString(FALLBACK_BG),
    foregroundColor: rgbString(WHITE),
    labelColor: rgbString(WHITE),
    storeCard: { primaryFields: [{ key: "deleted", label: "", value: "Karte gelöscht" }] },
  });
}

function signedPass(passJson: Record<string, unknown>): Buffer {
  const certs = loadCerts();
  const image = placeholderPng();
  const pass = new PKPass(
    {
      "pass.json": Buffer.from(JSON.stringify(passJson), "utf8"),
      "icon.png": image,
      "icon@2x.png": image,
      "logo.png": image,
      "logo@2x.png": image,
    },
    {
      wwdr: certs.wwdr,
      signerCert: certs.signerCert,
      signerKey: certs.signerKey,
      signerKeyPassphrase: certs.signerKeyPassphrase,
    },
  );
  return pass.getAsBuffer();
}

// ─── Pass generation ────────────────────────────────────────────────────────

export async function generateApplePass(input: ApplePassInput): Promise<Buffer> {
  const certs = loadCerts();

  const bg =
    parseColor(input.program.primaryColor) ??
    parseColor(input.restaurant.primaryColor) ??
    FALLBACK_BG;
  const fg = luminance(bg) < 0.6 ? WHITE : NEAR_BLACK;

  const unit = unitPlural(input.program);
  const primaryFields =
    input.program.mode === "stamp"
      ? [
          {
            key: "progress",
            label: unit,
            value: `${input.card.stampCount} / ${input.program.stampsRequired}`,
          },
        ]
      : [
          {
            key: "points",
            label: unit,
            value: `${input.card.pointsBalance}`,
          },
        ];

  const secondaryFields: Array<{ key: string; label: string; value: string }> = [
    {
      key: "cardNumber",
      label: "Kartennummer",
      value: input.card.cardNumber,
    },
    {
      key: "guestName",
      label: "Name",
      value: input.guest.firstName,
    },
  ];

  const auxiliaryFields: Array<{ key: string; label: string; value: string }> = [
    {
      key: "reward",
      label: "Belohnung",
      value: input.program.rewardTitle,
    },
  ];
  if (input.card.expiresAt) {
    auxiliaryFields.push({
      key: "expires",
      label: "Gültig bis",
      value: formatDateDE(input.card.expiresAt),
    });
  }

  const backFields: Array<{ key: string; label: string; value: string }> = [];
  if (input.program.rewardDescription) {
    backFields.push({
      key: "rewardDescription",
      label: "Belohnung",
      value: input.program.rewardDescription,
    });
  }
  if (input.program.terms) {
    backFields.push({
      key: "terms",
      label: "Bedingungen",
      value: input.program.terms,
    });
  }
  backFields.push({
    key: "phone",
    label: "Telefon",
    value: input.restaurant.phone,
  });
  backFields.push({
    key: "address",
    label: "Adresse",
    value: input.restaurant.address,
  });

  const passJson: Record<string, unknown> = {
    formatVersion: 1,
    passTypeIdentifier: certs.passTypeIdentifier,
    teamIdentifier: certs.teamIdentifier,
    organizationName: "platzeo",
    serialNumber: input.card.appleSerialNumber,
    description: `${input.restaurant.name} · Treuekarte`,
    logoText: input.restaurant.name,
    backgroundColor: rgbString(bg),
    foregroundColor: rgbString(fg),
    labelColor: rgbString(fg),
    // Apple Wallet appends `/v1/devices/...`, `/v1/passes/...`, `/v1/log` to
    // this base, so it must NOT end with `/v1` (would double up → 404).
    webServiceURL: `${input.webServiceBaseUrl.replace(/\/+$/, "")}/api/loyalty/apple-webservice`,
    authenticationToken: input.authenticationToken,
    barcodes: [
      {
        format: "PKBarcodeFormatQR",
        message: input.card.qrToken,
        messageEncoding: "iso-8859-1",
        altText: input.card.cardNumber,
      },
    ],
    storeCard: {
      primaryFields,
      secondaryFields,
      auxiliaryFields,
      backFields,
    },
  };

  return signedPass(passJson);
}
