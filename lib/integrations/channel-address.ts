/**
 * The address of a Slack or Teams channel lets whoever has it write there,
 * so it is stored encrypted (AES-256-GCM, bound to the webhook row) and
 * only opened to send. The key is derived from TWO_FACTOR_KEY with a label
 * of its own. Without that variable the two channels are not offered.
 */
import { hkdfSync } from "node:crypto";
import { decryptSecret, encryptSecret, twoFactorKey } from "@/lib/two-factor/key";

function addressKey(): Buffer | null {
  const base = twoFactorKey();
  return base && Buffer.from(hkdfSync("sha256", base, "", "platzeo:channel-address:v1", 32));
}

export const canStoreAddresses = () => addressKey() !== null;

export function sealAddress(url: string, webhookId: string): string | null {
  const key = addressKey();
  return key && encryptSecret(Buffer.from(url), `channel:${webhookId}`, key);
}

/** The address, or null when it was not sealed with this key for this row. */
export function openAddress(stored: string, webhookId: string): string | null {
  const key = addressKey();
  return (key && decryptSecret(stored, `channel:${webhookId}`, key)?.toString("utf8")) ?? null;
}
