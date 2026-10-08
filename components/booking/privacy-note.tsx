// The sentence under every guest form of a booking page: who gets the
// details, and where the privacy information is. The restaurant is the
// controller and Platzeo processes for it (/datenschutz, section 2). A
// restaurant that has linked its own privacy policy gets that link. One that
// has not (every new restaurant) used to show no privacy information at all;
// its guests are told that Platzeo runs the form on the restaurant's behalf
// and are given Platzeo's notice, which describes exactly this processing.
// Nothing here speaks for the restaurant beyond those two facts.
import { rootOrigin } from "@/lib/restaurant-url";

export type PrivacyNotePurpose = "reservation" | "signup" | "booking";

const TEXT = {
  de: {
    fallbackName: "das Restaurant",
    note: {
      reservation: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Reservierung zu bearbeiten.`,
      signup: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Anmeldung zu bearbeiten.`,
      booking: (name: string) => `Ihre Angaben erhält ${name}, um Ihre Buchung zu bearbeiten.`,
    },
    privacy: "Datenschutz",
    processor: "Platzeo stellt dieses Formular bereit und verarbeitet die Angaben im Auftrag des Restaurants:",
    processorLink: "Datenschutzhinweise von Platzeo",
  },
  en: {
    fallbackName: "the restaurant",
    note: {
      reservation: (name: string) => `Your details go to ${name} to handle your reservation.`,
      signup: (name: string) => `Your details go to ${name} to handle your sign-up.`,
      booking: (name: string) => `Your details go to ${name} to handle your booking.`,
    },
    privacy: "Privacy policy",
    processor: "Platzeo provides this form and processes your details on the restaurant's behalf:",
    processorLink: "Platzeo's privacy notice (in German)",
  },
} as const;

/** The restaurant's own privacy policy, when it is a usable web address. */
export function usablePrivacyUrl(value: string | null | undefined): string | null {
  return typeof value === "string" && /^https?:\/\/\S+$/i.test(value.trim()) ? value.trim() : null;
}

export function PrivacyNote({
  lang,
  purpose,
  restaurantName,
  privacyUrl,
  className = "text-xs text-[var(--color-on-surface-variant)]",
}: {
  lang: "de" | "en";
  purpose: PrivacyNotePurpose;
  restaurantName?: string | null;
  privacyUrl?: string | null;
  className?: string;
}) {
  const t = TEXT[lang === "en" ? "en" : "de"];
  const name = restaurantName?.trim() || t.fallbackName;
  const own = usablePrivacyUrl(privacyUrl);
  const linkClass = "underline hover:text-[var(--color-on-surface)]";
  return (
    <p className={`${className} [overflow-wrap:anywhere]`} data-privacy-note={own ? "restaurant" : "platzeo"}>
      {t.note[purpose](name)}{" "}
      {own ? (
        <a href={own} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {t.privacy}
        </a>
      ) : (
        <>
          {t.processor}{" "}
          <a href={`${rootOrigin()}/datenschutz`} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {t.processorLink}
          </a>
        </>
      )}
    </p>
  );
}
