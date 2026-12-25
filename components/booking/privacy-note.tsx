// The sentence under every guest form of a booking page: who gets the
// details, and where the privacy information is. The restaurant is the
// controller and Platzeo processes for it (/datenschutz, section 2). A
// restaurant that has linked its own privacy policy gets that link. One that
// has not (every new restaurant) used to show no privacy information at all;
// its guests are told that Platzeo runs the form on the restaurant's behalf
// and are given Platzeo's notice, which describes exactly this processing.
// Nothing here speaks for the restaurant beyond those two facts.
//
// A third case exists only while the generated privacy notice is switched
// on (lib/legal/links.ts, off until the owner approves its text): a
// restaurant without its own link gets the notice Platzeo generates for it.
// The sentence then still says that Platzeo processes on the restaurant's
// behalf, and links that notice instead of Platzeo's own.
import { rootOrigin } from "@/lib/restaurant-url";
import { isGeneratedPrivacyUrl } from "@/lib/legal/generated-privacy";

export type PrivacyNotePurpose = "reservation" | "signup" | "booking" | "voucher";

const TEXT = {
  de: {
    fallbackName: "das Restaurant",
    note: {
      reservation: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Reservierung zu bearbeiten.`,
      signup: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Anmeldung zu bearbeiten.`,
      booking: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Buchung zu bearbeiten.`,
      voucher: (name: string) => `Die Angaben erhält ${name}, um den Gutschein auszustellen und zu senden.`,
    },
    privacy: "Datenschutz",
    processor: "Platzeo stellt dieses Formular bereit und verarbeitet die Angaben im Auftrag des Restaurants:",
    processorLink: "Datenschutzhinweise von Platzeo",
    generatedLink: "Datenschutzhinweise",
    review: (name: string) =>
      `Nach Ihrem Besuch bittet ${name} Sie per E-Mail um eine Bewertung. Dem können Sie jederzeit widersprechen, auch über den Link in der E-Mail.`,
  },
  en: {
    fallbackName: "the restaurant",
    note: {
      reservation: (name: string) => `Your details go to ${name} to handle your reservation.`,
      signup: (name: string) => `Your details go to ${name} to handle your sign-up.`,
      booking: (name: string) => `Your details go to ${name} to handle your booking.`,
      voucher: (name: string) => `These details go to ${name} to issue and send the voucher.`,
    },
    privacy: "Privacy policy",
    processor: "Platzeo provides this form and processes your details on the restaurant's behalf:",
    processorLink: "Platzeo's privacy notice (in German)",
    generatedLink: "Privacy notice",
    review: (name: string) =>
      `After your visit ${name} will ask you for a review by email. You can object at any time, also through the link in the email.`,
  },
} as const;

/** The restaurant's own privacy policy, when it is a usable web address. */
export function usablePrivacyUrl(value: string | null | undefined): string | null {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim()) ? value.trim() : null;
}

/** Where the forms send a guest for privacy information: the restaurant's notice, else Platzeo's. */
export function privacyHref(privacyUrl: string | null | undefined, lang: "de" | "en"): string {
  const link = usablePrivacyUrl(privacyUrl);
  if (!link) return `${rootOrigin()}/datenschutz`;
  return lang === "en" && isGeneratedPrivacyUrl(link) ? `${link}?lang=en` : link;
}

export function PrivacyNote({
  lang,
  purpose,
  restaurantName,
  privacyUrl,
  asksForReview = false,
  className = "text-xs text-[var(--color-on-surface-variant)]",
}: {
  lang: "de" | "en";
  purpose: PrivacyNotePurpose;
  restaurantName?: string | null;
  privacyUrl?: string | null;
  /**
   * The restaurant sends a mail after the visit (lib/reviews): guests have to
   * be told here, and the form sends REVIEW_NOTICE along.
   */
  asksForReview?: boolean;
  className?: string;
}) {
  const t = TEXT[lang === "en" ? "en" : "de"];
  const name = restaurantName?.trim() || t.fallbackName;
  const link = usablePrivacyUrl(privacyUrl);
  // The notice Platzeo generated for the restaurant is not the restaurant's
  // own policy: the sentence keeps saying who runs the form.
  const generated = link && isGeneratedPrivacyUrl(link) ? link : null;
  const own = generated ? null : link;
  const linkClass = "underline hover:text-[var(--color-on-surface)]";
  return (
    <p
      className={`${className} [overflow-wrap:anywhere]`}
      data-privacy-note={own ? "restaurant" : generated ? "generated" : "platzeo"}
    >
      {t.note[purpose](name)}{" "}
      {generated ? (
        <>
          {t.processor}{" "}
          <a href={privacyHref(generated, lang)} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {t.generatedLink}
          </a>
        </>
      ) : own ? (
        <a href={own} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {t.privacy}
        </a>
      ) : (
        <>
          {t.processor}{" "}
          <a href={privacyHref(null, lang)} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {t.processorLink}
          </a>
        </>
      )}
      {asksForReview && <span className="block mt-1">{t.review(name)}</span>}
    </p>
  );
}
