/** The code on a voucher and how long one counts (lib/vouchers). */
import { expect, it } from "vitest";
import { CODE_ALPHABET, CODE_LENGTH, readCode, showCode } from "@/lib/vouchers/code";
import { newCode } from "@/lib/vouchers/new-code";
import { ApiError } from "@/lib/api-request";
import { decided } from "@/lib/vouchers/retry";
import { validUntil, workDay } from "@/lib/vouchers/rules";

it("100,000 codes are all different, and every place takes every letter equally often", () => {
  const codes = Array.from({ length: 100_000 }, newCode);
  expect(new Set(codes).size).toBe(codes.length);
  const expected = codes.length / CODE_ALPHABET.length;
  for (let place = 0; place < CODE_LENGTH; place++) {
    const seen = new Map<string, number>();
    for (const code of codes) seen.set(code[place], (seen.get(code[place]) ?? 0) + 1);
    // 3125 of each; ten standard deviations are 550.
    for (const letter of CODE_ALPHABET) expect(Math.abs((seen.get(letter) ?? 0) - expected), `${letter} at ${place}`).toBeLessThan(550);
  }
});

it("a code is read however it was typed, and out of the address in the square one", () => {
  const code = "K7QM2XPA9RTC";
  expect(showCode(code)).toBe("K7QM-2XPA-9RTC");
  for (const text of ["k7qm-2xpa-9rtc", " K7QM 2XPA 9RTC ", "https://www.example.de/admin/vouchers?code=K7QM-2XPA-9RTC"]) expect(readCode(text), text).toBe(code);
  for (const text of ["K7QM-2XPA", "K7QM-2XPA-9RT0", "", null, `${code}X`]) expect(readCode(text), String(text)).toBeNull();
});

it("a press keeps its id until the server has decided", () => {
  const answer = (status: number) => new ApiError(status, "");
  for (const status of [401, 403, 429, 500, 502]) expect(decided(answer(status)), String(status)).toBe(false);
  expect(decided(new TypeError("Failed to fetch"))).toBe(false);
  for (const status of [400, 404, 409]) expect(decided(answer(status)), String(status)).toBe(true);
});

it("the evening goes on until 4 in the morning", () => {
  expect([workDay(new Date("2026-12-24T22:30:00Z")), workDay(new Date("2026-12-25T02:59:00Z")), workDay(new Date("2026-12-25T03:00:00Z"))]).toEqual(["2026-12-24", "2026-12-24", "2026-12-25"]);
});

it("a voucher counts until the end of the third year after the sale", () => {
  expect(validUntil("2026-12-24")).toBe("2029-12-31");
  expect(validUntil("2027-01-01")).toBe("2030-12-31");
});
