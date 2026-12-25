/**
 * The code on a voucher: twelve letters and digits without 0, O, 1 and I, so
 * nobody types the wrong one. 60 bits, drawn at random (new-code.ts): no code
 * tells anything about another. Pure.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 12;

const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** "K7QM-2XPA-9RTC", as it is printed. */
export const showCode = (code: string): string => code.match(/.{1,4}/g)?.join("-") ?? code;

/** "…9RTC": enough to tell two apart in a list. The whole code is money. */
export const shortCode = (code: string): string => `…${code.slice(-4)}`;

const FOUR = `[${CODE_ALPHABET}]{4}`;
/** Looks ahead only, so it also finds one that begins inside a wrong one: "fuer K7QM 2XPA 9RTC". */
const MAYBE_CODE = new RegExp(`(?<![A-Z0-9])(?=(${Array(3).fill(FOUR).join("[\\s._\u2013-]{0,3}")})(?![A-Z0-9]))`, "gi");

/** Everything in what somebody wrote that has the shape of a code. Ordinary words can have it too: only the database knows which are codes. */
export const maybeCodes = (text: string): { at: number; typed: string; code: string }[] =>
  [...text.matchAll(MAYBE_CODE)].flatMap((m) => {
    const code = readCode(m[1].replace(/\u2013/g, "-"));
    return code ? [{ at: m.index, typed: m[1], code }] : [];
  });

/** What was typed or read by a camera, also an address with the code in it. Null: no code of ours. */
export function readCode(text: unknown): string | null {
  if (typeof text !== "string" || text.length > 500) return null;
  const typed = /[?&]code=([^&#]+)/.exec(text)?.[1] ?? text;
  const code = typed.replace(/%20|[\s._-]/g, "").toUpperCase();
  return CODE.test(code) ? code : null;
}
