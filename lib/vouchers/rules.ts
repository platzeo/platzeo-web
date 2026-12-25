/** What a restaurant sells, how long a voucher counts, and what the pages say about it. Pure. */
import { addDaysStr, dateStrInTz, minuteOfDayInTz } from "@/lib/dates";
import { formatCents, type PaymentLang } from "@/lib/payments/guarantee";

export type VoucherSettings = { enabled: boolean; amounts: number[]; minCents: number; maxCents: number };

export const DEFAULT_VOUCHER_SETTINGS: VoucherSettings = { enabled: false, amounts: [2500, 5000, 10000], minCents: 1000, maxCents: 50000 };

/** The limits of the limits, in cents. The same are in the database (0089). */
export const VOUCHER_BOUNDS = { min: 100, max: 100000 };
export const MAX_AMOUNTS = 6;
export const MAX_NAME = 100;
export const MAX_MESSAGE = 300;

/** Of a restaurant's status: nobody can redeem anything there. */
export const CLOSED = ["setup", "suspended", "archived"] as const;

/** What the form offers and what the server takes. */
export const mayBuy = (settings: VoucherSettings, cents: number): boolean =>
  Number.isInteger(cents) && (settings.amounts.includes(cents) || (cents >= settings.minCents && cents <= settings.maxCents));

/** Until the end of the third year after the one it was sold in (§§ 195, 199 BGB). `day`: YYYY-MM-DD. */
export const validUntil = (day: string): string => `${Number(day.slice(0, 4)) + 3}-12-31`;

/** The evening belongs to the day it began on: a new one starts at 4 in the morning. */
export const workDay = (at: Date): string => (minuteOfDayInTz(at) < 4 * 60 ? addDaysStr(dateStrInTz(at), -1) : dateStrInTz(at));

/** "31.12.2029", "31 December 2029". */
export function formatValidUntil(day: string, lang: PaymentLang): string {
  const [year, month, date] = day.split("-").map(Number);
  if (lang === "de") return `${date}.${month}.${year}`;
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Above the button that pays, and stored with the payment. */
export function voucherTerms(until: string, lang: PaymentLang): string {
  const day = formatValidUntil(until, lang);
  return lang === "en" ? `Valid until ${day}, can be used in several parts.` : `Gültig bis ${day}, auch in mehreren Teilen einlösbar.`;
}

export const voucherTitle = (cents: number, lang: PaymentLang): string =>
  lang === "en" ? `Voucher for ${formatCents(cents, lang)}` : `Gutschein über ${formatCents(cents, lang)}`;
