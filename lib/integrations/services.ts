/**
 * The services behind "Verbindungen" that have a row in `connections`: which
 * there are, what they are called and which ids they take. No imports that
 * need the server, the settings page and the booking page use this file.
 */
export const NEWSLETTER_KINDS = ["brevo", "mailchimp", "cleverreach"] as const;
export type NewsletterKind = (typeof NEWSLETTER_KINDS)[number];

export const TRACKING_KINDS = ["ga4", "matomo", "meta"] as const;
export type TrackingKind = (typeof TRACKING_KINDS)[number];

export type ServiceKind = NewsletterKind | TrackingKind;

export const SERVICE_LABELS: Record<ServiceKind, string> = {
  brevo: "Brevo",
  mailchimp: "Mailchimp",
  cleverreach: "CleverReach",
  ga4: "Google Analytics",
  matomo: "Matomo",
  meta: "Meta-Pixel",
};

const oneOf = <T extends string>(list: readonly T[]) => (value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);
export const isNewsletterKind = oneOf(NEWSLETTER_KINDS);
export const isTrackingKind = oneOf(TRACKING_KINDS);
export const isServiceKind = (value: unknown): value is ServiceKind => isNewsletterKind(value) || isTrackingKind(value);

/** What the booking page measures with. Only ids, all of them visible to every guest who said yes. */
export type TrackingConfig = {
  ga4?: { id: string };
  matomo?: { url: string; siteId: string };
  meta?: { id: string };
};

/** The folder Matomo is installed in, always https and with a slash at the end; null when it cannot be one. */
export function matomoAddress(value: string): string | null {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
  const folder = url.pathname.replace(/\/(?:index|matomo|piwik)\.(?:php|js)$/i, "/");
  return `${url.origin}${folder.endsWith("/") ? folder : `${folder}/`}`;
}

/** The entries of a statistics service as they are stored, or what is wrong, by field. */
export function trackingSettings(
  kind: TrackingKind,
  input: Record<string, string | undefined>,
): { ok: true; settings: Record<string, string> } | { ok: false; field: string; message: string } {
  const id = (input.id ?? "").trim();
  if (kind === "ga4") {
    return /^G-[A-Z0-9]{4,20}$/i.test(id)
      ? { ok: true, settings: { id: id.toUpperCase() } }
      : { ok: false, field: "id", message: "Die Mess-ID beginnt mit „G-“ und steht in Google Analytics unter „Datenstreams“." };
  }
  if (kind === "meta") {
    return /^\d{10,20}$/.test(id)
      ? { ok: true, settings: { id } }
      : { ok: false, field: "id", message: "Die Pixel-ID besteht nur aus Ziffern und steht im Meta Events Manager." };
  }
  const url = matomoAddress(input.url ?? "");
  if (!url) return { ok: false, field: "url", message: "Bitte geben Sie die Adresse Ihres Matomo mit https:// ein." };
  return /^[1-9]\d{0,8}$/.test(id)
    ? { ok: true, settings: { url, id } }
    : { ok: false, field: "id", message: "Die Website-ID ist eine Zahl und steht in Matomo unter „Websites“." };
}
