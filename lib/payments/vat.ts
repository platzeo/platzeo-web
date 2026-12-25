/** What a guest reads about VAT next to the price of a ticket or a voucher. Pure. */
import type { PaymentLang } from "./guarantee";

/** `smallBusiness`: the seller charges none (§ 19 UStG, `organisations.small_business`). */
export function vatText(smallBusiness: boolean, lang: PaymentLang): string {
  if (smallBusiness) {
    return lang === "en"
      ? "No VAT is charged under §\u00a019 of the German VAT Act."
      : "Gemäß §\u00a019 UStG wird keine Umsatzsteuer berechnet.";
  }
  return lang === "en" ? "incl. VAT" : "inkl. MwSt.";
}
