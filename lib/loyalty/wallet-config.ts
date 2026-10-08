import fs from "node:fs";
import path from "node:path";

/**
 * Can this server produce wallet passes at all? Pages, mails and the admin
 * ask here before they show a wallet button, and the pass routes ask before
 * they try: without credentials a button would lead to an error page.
 *
 * Nothing here talks to Apple or Google. It only looks at the environment
 * and, for Apple, whether the certificate files are on disk.
 */

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function fileExists(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

let appleCache: { key: string; ok: boolean } | null = null;

/**
 * Apple: pass type id, team id and a certificate directory that holds the
 * signer certificate, its key and the WWDR certificate (the same names
 * lib/loyalty/apple-pass.ts loads).
 */
export function isAppleWalletConfigured(): boolean {
  const certDir = env("APPLE_WALLET_CERT_DIR");
  const passType = env("APPLE_WALLET_PASS_TYPE_ID");
  const team = env("APPLE_WALLET_TEAM_ID");
  if (!certDir || !passType || !team) return false;

  const signer = env("APPLE_WALLET_SIGNER_CERT") ?? "pass.pem";
  const wwdr = env("APPLE_WALLET_WWDR_CERT") ?? "AppleWWDRCAG4.pem";
  const keyName = env("APPLE_WALLET_SIGNER_KEY");
  const key = [certDir, passType, team, signer, wwdr, keyName ?? ""].join("|");
  if (appleCache?.key === key) return appleCache.ok;

  let ok = fileExists(path.join(certDir, signer)) && fileExists(path.join(certDir, wwdr));
  if (ok) {
    if (keyName) {
      ok = fileExists(path.join(certDir, keyName));
    } else {
      try {
        ok = fs.readdirSync(certDir).some((f) => f.toLowerCase().endsWith(".key"));
      } catch {
        ok = false;
      }
    }
  }
  appleCache = { key, ok };
  return ok;
}

/** Google: issuer id and a service account (address and key). */
export function isGoogleWalletConfigured(): boolean {
  return Boolean(
    env("GOOGLE_WALLET_ISSUER_ID") &&
      env("GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL") &&
      env("GOOGLE_WALLET_SERVICE_ACCOUNT_KEY"),
  );
}

export interface WalletAvailability {
  apple: boolean;
  google: boolean;
}

export function walletAvailability(): WalletAvailability {
  return { apple: isAppleWalletConfigured(), google: isGoogleWalletConfigured() };
}
