/**
 * Values that open something at another service (the address of a Slack
 * channel, the key of a newsletter service) are stored encrypted with
 * AES-256-GCM, bound to their row. The key is derived from TWO_FACTOR_KEY
 * with a label per use. Without that variable nothing can be sealed, and
 * what needs it is not offered.
 */
import { hkdfSync } from "node:crypto";
import { decryptSecret, encryptSecret, twoFactorKey } from "@/lib/two-factor/key";

export function sealer(label: string, prefix: string) {
  const key = (): Buffer | null => {
    const base = twoFactorKey();
    return base && Buffer.from(hkdfSync("sha256", base, "", label, 32));
  };
  return {
    available: () => key() !== null,
    seal(value: string, rowId: string): string | null {
      const k = key();
      return k && encryptSecret(Buffer.from(value), `${prefix}:${rowId}`, k);
    },
    /** The value, or null when it was not sealed with this key for this row. */
    open(stored: string, rowId: string): string | null {
      const k = key();
      return (k && decryptSecret(stored, `${prefix}:${rowId}`, k)?.toString("utf8")) ?? null;
    },
  };
}
