/**
 * What a guest reads about the connected services: in the privacy notice
 * Platzeo generates (./privacy-template.tsx), and in the settings for a
 * restaurant that has a notice of its own and needs the words there.
 */
import type { NewsletterKind, TrackingKind } from "@/lib/integrations/services";

type Lang = "de" | "en";

const NEWSLETTER: Record<NewsletterKind, { de: string; en: string }> = {
  brevo: { de: "Brevo (Brevo SAS, Frankreich)", en: "Brevo (Brevo SAS, France)" },
  mailchimp: { de: "Mailchimp (The Rocket Science Group LLC, USA)", en: "Mailchimp (The Rocket Science Group LLC, USA)" },
  cleverreach: { de: "CleverReach (CleverReach GmbH & Co. KG, Deutschland)", en: "CleverReach (CleverReach GmbH & Co. KG, Germany)" },
};

const STATISTICS: Record<TrackingKind, { de: string; en: string }> = {
  ga4: {
    de: "Google Analytics (Google Ireland Limited, Irland) erhält dafür eine zufällige Kennung und verarbeitet die Daten auch in den USA. Die Kennung liegt im Speicher Ihres Browsers, bis Sie Ihre Zustimmung zurücknehmen oder den Speicher leeren.",
    en: "Google Analytics (Google Ireland Limited, Ireland) receives a random id for this and processes the data in the USA as well. The id is kept in your browser's storage until you take back your consent or clear the storage.",
  },
  matomo: {
    de: "Matomo betreibt das Restaurant selbst oder über einen Dienstleister, ohne Cookies auf dieser Seite.",
    en: "The restaurant runs Matomo itself or through a provider, without cookies on this page.",
  },
  meta: {
    de: "Meta (Meta Platforms Ireland Limited, Irland) misst damit, ob Anzeigen bei Facebook und Instagram zu Reservierungen führen, kann den Besuch Ihrem Konto dort zuordnen und verarbeitet die Daten auch in den USA.",
    en: "Meta (Meta Platforms Ireland Limited, Ireland) uses this to measure whether ads on Facebook and Instagram lead to reservations, can link the visit to your account there and processes the data in the USA as well.",
  },
};

export function newsletterServiceText(kind: NewsletterKind, lang: Lang): string {
  const service = NEWSLETTER[kind][lang];
  return lang === "de"
    ? `Ihre E-Mail-Adresse und Ihr Name gehen dafür an ${service}. Sie sind erst angemeldet, wenn Sie den Link in der E-Mail von dort bestätigt haben.`
    : `Your email address and your name go to ${service} for this. You are subscribed only once you have confirmed the link in the email from there.`;
}

export function statisticsText(kinds: readonly TrackingKind[], restaurant: string, lang: Lang): string {
  const services = kinds.map((kind) => STATISTICS[kind][lang]).join(" ");
  return lang === "de"
    ? `Wenn Sie auf der Buchungsseite zustimmen, misst ${restaurant}, wie sie genutzt wird: dass die Seite geöffnet, eine Uhrzeit gewählt und reserviert wurde, mit Personenzahl und Status. Der Dienst erhält dabei auch Ihre IP-Adresse, Ihren Browser und die Website, von der Sie kommen, aber weder Namen noch Kontaktdaten. ${services} Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO, § 25 Abs. 1 TDDDG). Ohne sie wird nichts dorthin gesendet. Ihre Antwort können Sie jederzeit unten auf der Buchungsseite unter „Statistik“ ändern; sie bleibt ein Jahr in Ihrem Browser gespeichert.`
    : `If you agree on the booking page, ${restaurant} measures how it is used: that the page was opened, that a time was chosen and that a reservation was made, with the number of guests and its status. The service also receives your IP address, your browser and the website you came from, but no name and no contact details. ${services} The legal basis is your consent (Art. 6(1)(a) GDPR, § 25(1) TDDDG). Without it nothing is sent there. You can change your answer at any time under “Statistics” at the bottom of the booking page; it is kept in your browser for a year.`;
}

/** For the restaurant's own notice, which has no newsletter section of ours around it. */
export function newsletterText(kind: NewsletterKind, restaurant: string): string {
  return `Im Reservierungsformular können Sie ankreuzen, dass Sie den Newsletter von ${restaurant} erhalten möchten. ${newsletterServiceText(kind, "de")} Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Sie können sie jederzeit widerrufen, mit dem Link im Newsletter oder mit einer Nachricht an ${restaurant}.`;
}
