/**
 * What the owner reads about the Stripe account, in one line. Pure: used by
 * the route and by the settings page.
 */

export type AccountFacts = {
  chargesEnabled: boolean;
  cardPayments: string;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  disabledReason: string | null;
  requirements: string[];
  payoutTo: string | null;
};

/** `disabledReason` of an account that took our access away. Ours, not Stripe's. */
export const CUT_OFF = "access_revoked";

export type AccountState = "none" | "cut_off" | "started" | "missing" | "checking" | "blocked" | "no_payouts" | "ready";

/** Guests can pay to this account right now. */
export const canCharge = (a: Pick<AccountFacts, "chargesEnabled" | "cardPayments">) =>
  a.chargesEnabled && a.cardPayments === "active";

export function accountState(a: AccountFacts | null): AccountState {
  if (!a) return "none";
  if (a.disabledReason === CUT_OFF) return "cut_off";
  if (a.disabledReason?.startsWith("rejected") || a.disabledReason === "platform_paused") return "blocked";
  if (!a.detailsSubmitted) return "started";
  if (canCharge(a) && a.payoutsEnabled) return "ready";
  if (a.requirements.length > 0) return "missing";
  return canCharge(a) ? "no_payouts" : "checking";
}

/** Stripe's names for what it wants to know, by how they begin or end. */
const WANTED: [RegExp, string][] = [
  [/external_account/, "Bankverbindung"],
  [/verification\.(?:additional_)?document/, "ein Ausweisfoto"],
  [/^company\.verification/, "einen Firmennachweis"],
  [/\.dob\./, "das Geburtsdatum"],
  [/\.address\./, "die Adresse"],
  [/\.phone$/, "eine Telefonnummer"],
  [/\.email$/, "eine E-Mail-Adresse"],
  [/(?:tax_id|vat_id|registration_number)/, "Steuernummer oder Registernummer"],
  [/(?:owners|directors|executives)/, "Angaben zu Inhabern und Geschäftsführung"],
  [/business_profile|statement_descriptor/, "Angaben zum Betrieb"],
  [/tos_acceptance/, "die Zustimmung zu den Bedingungen von Stripe"],
];

export function wantedInWords(requirements: string[]): string {
  const words = new Set(requirements.map((r) => WANTED.find(([pattern]) => pattern.test(r))?.[1] ?? "weitere Angaben"));
  const list = [...words].slice(0, 3);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} und ${list[list.length - 1]}` : (list[0] ?? "weitere Angaben");
}

export function accountLine(a: AccountFacts | null): string {
  switch (accountState(a)) {
    case "none":
      return "Für Anzahlungen und hinterlegte Karten brauchen Sie ein Konto bei Stripe. Das Geld geht direkt an Sie.";
    case "cut_off":
      return "Die Verbindung zu Ihrem Stripe-Konto wurde bei Stripe getrennt. Gäste können nicht mehr zahlen. Offene Erstattungen machen Sie bitte direkt bei Stripe.";
    case "started":
      return "Die Einrichtung bei Stripe ist noch nicht abgeschlossen.";
    case "missing":
      return canCharge(a!)
        ? `Gäste können zahlen, Auszahlungen warten noch. Stripe braucht noch: ${wantedInWords(a!.requirements)}.`
        : `Stripe braucht noch: ${wantedInWords(a!.requirements)}.`;
    case "checking":
      return "Stripe prüft Ihre Angaben. Sie müssen im Moment nichts tun.";
    case "blocked":
      return "Stripe hat dieses Konto gesperrt. Bitte wenden Sie sich an den Support von Stripe.";
    case "no_payouts":
      return "Gäste können zahlen. Auszahlungen gibt Stripe nach der Prüfung frei.";
    case "ready":
      return a!.payoutTo ? `Bereit. Auszahlungen gehen auf ${a!.payoutTo}.` : "Bereit.";
  }
}
