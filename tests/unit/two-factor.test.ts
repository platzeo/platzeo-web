import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKUP_CODE_COUNT, hashBackupCode, newBackupCodes, normaliseBackupCode } from "@/lib/two-factor/backup-codes";
import { decryptSecret, encryptSecret, twoFactorKey } from "@/lib/two-factor/key";
import { twoFactorRequirement } from "@/lib/two-factor/requirement";
import { fromBase32, matchTotp, newTotpSecret, toBase32, totpCode, totpStep } from "@/lib/two-factor/totp";

// RFC 6238, appendix B. The seeds are the ASCII digits 1234567890 repeated
// to the length of the hash.
const seed = (length: number) => Buffer.from("1234567890".repeat(7).slice(0, length));
const VECTORS: [seconds: number, sha1: string, sha256: string, sha512: string][] = [
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1111111111, "14050471", "67062674", "99943326"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
  [20000000000, "65353130", "77737706", "47863826"],
];

describe("codes of the authenticator app", () => {
  it.each(VECTORS)("match RFC 6238 at %i seconds", (seconds, sha1, sha256, sha512) => {
    const step = totpStep(seconds * 1000);
    expect(totpCode(seed(20), step, { digits: 8 })).toBe(sha1);
    expect(totpCode(seed(32), step, { digits: 8, algorithm: "sha256" })).toBe(sha256);
    expect(totpCode(seed(64), step, { digits: 8, algorithm: "sha512" })).toBe(sha512);
    // What the apps show: the last six digits of the SHA-1 code.
    expect(totpCode(seed(20), step)).toBe(sha1.slice(2));
  });

  it("are accepted one step early and late, not two", () => {
    const secret = seed(20);
    const now = 1234567890_000;
    const step = totpStep(now);
    for (const drift of [-1, 0, 1]) expect(matchTotp(secret, totpCode(secret, step + drift), now)).toBe(step + drift);
    for (const drift of [-2, 2]) expect(matchTotp(secret, totpCode(secret, step + drift), now)).toBeNull();
    for (const junk of ["", "12345", "1234567", "abcdef", "12 456"]) expect(matchTotp(secret, junk, now)).toBeNull();
  });

  it("base32 as in RFC 4648, and back", () => {
    expect(toBase32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(fromBase32("mzxw 6ytb-oi==").toString()).toBe("foobar");
    const secret = newTotpSecret();
    expect(secret).toHaveLength(20);
    expect(fromBase32(toBase32(secret)).equals(secret)).toBe(true);
    expect(() => fromBase32("0189")).toThrow();
  });
});

describe("the stored secret", () => {
  afterEach(() => vi.unstubAllEnvs());
  const key = Buffer.alloc(32, 7);

  it("opens only with its key, for its account and unchanged", () => {
    const secret = newTotpSecret();
    const stored = encryptSecret(secret, "user-1", key);
    expect(decryptSecret(stored, "user-1", key)?.equals(secret)).toBe(true);
    expect(decryptSecret(stored, "user-2", key)).toBeNull();
    expect(decryptSecret(stored, "user-1", Buffer.alloc(32, 8))).toBeNull();
    const parts = stored.split(".");
    parts[3] = Buffer.from("other data, same shape").toString("base64url");
    expect(decryptSecret(parts.join("."), "user-1", key)).toBeNull();
    expect(encryptSecret(secret, "user-1", key)).not.toBe(stored);
  });

  it("the key is 32 bytes as base64 or hex; anything else counts as missing", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("TWO_FACTOR_KEY", key.toString("base64"));
    expect(twoFactorKey()?.equals(key)).toBe(true);
    vi.stubEnv("TWO_FACTOR_KEY", key.toString("hex"));
    expect(twoFactorKey()?.equals(key)).toBe(true);
    for (const bad of ["", "too-short", Buffer.alloc(16).toString("base64")]) {
      vi.stubEnv("TWO_FACTOR_KEY", bad);
      expect(twoFactorKey()).toBeNull();
    }
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describe("backup codes", () => {
  it("ten different ones, recognised however they are typed", async () => {
    const codes = newBackupCodes();
    expect(new Set(codes).size).toBe(BACKUP_CODE_COUNT);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const plain = normaliseBackupCode(codes[0]);
    expect(normaliseBackupCode(` ${codes[0].toUpperCase().replace("-", " ")} `)).toBe(plain);
    for (const bad of ["", "abc", "abcde-fghi0", "123456"]) expect(normaliseBackupCode(bad)).toBeNull();
    const hash = await hashBackupCode("user-1", plain!);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashBackupCode("user-2", plain!)).not.toBe(hash);
  });
});

describe("who has to have a second step", () => {
  it("platform admins always, everybody else when their organisation asks", () => {
    expect(twoFactorRequirement({ role: "platform_admin", organisationRequires: false })).toBe("platform");
    expect(twoFactorRequirement({ role: "org_owner", organisationRequires: true })).toBe("organisation");
    for (const role of ["platform_support", "org_owner", "host"]) {
      expect(twoFactorRequirement({ role, organisationRequires: false })).toBeNull();
    }
  });
});
