"use client";

// Client half of /[slug]/verify. Opening the page only looks the booking up
// (GET); the guest confirms it with one click (POST). Mail scanners and link
// previews open links as well, and opening alone must not confirm anything.
// Styled purely via the booking CSS variables the server page sets, so the
// restaurant's theme applies.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Clock, Loader2, X } from "lucide-react";
import { getBookingStrings, type BookingLang } from "@/lib/booking-i18n";

interface VerifyClientProps {
  slug: string;
  token: string | null;
  lang: BookingLang;
  /** The language the link carried (`?lang=`), null when it followed the restaurant. */
  linkLang: BookingLang | null;
}

/** Body of GET and POST /api/booking/[slug]/verify. The GET answers
 *  `status: "awaiting_confirmation"` with the booking; the POST answers the
 *  status the reservation has now. Failures carry a BookingErrorCode in
 *  `code` plus a localised message in `error` (and, for older responses,
 *  `message`). */
interface VerifyResult {
  valid: boolean;
  status?: string;
  reservation?: { date: string; time: string; partySize: number };
  code?: string;
  error?: string;
  message?: string;
}

type Failure = "TOKEN_EXPIRED" | "ALREADY_VERIFIED" | "ALREADY_CANCELLED" | "TOKEN_INVALID" | "NETWORK";

const STRINGS = {
  de: {
    verifying: "Reservierung wird geladen…",
    confirmTitle: "Reservierung bestätigen",
    confirmBody: "Bitte bestätigen Sie Ihre Reservierung mit einem Klick.",
    confirmButton: "Jetzt bestätigen",
    confirming: "Wird bestätigt…",
    persons: (n: number) => (n === 1 ? "1 Person" : `${n} Personen`),
    at: (time: string) => `${time} Uhr`,
    noTokenTitle: "Ungültiger Link",
    noTokenBody: "Kein Bestätigungstoken angegeben.",
    emailConfirmed: "E-Mail bestätigt!",
    reservationConfirmed: "Reservierung bestätigt!",
    pendingBody:
      "Ihre E-Mail wurde bestätigt. Das Restaurant wird Ihre Anfrage in Kürze bearbeiten. Sie erhalten eine weitere E-Mail mit der Bestätigung.",
    confirmedBody:
      "Ihre Reservierung wurde erfolgreich bestätigt. Sie erhalten in Kürze eine Bestätigung per E-Mail.",
    backToBooking: "Zurück zur Buchungsseite",
    newBooking: "Neue Reservierung",
    failures: {
      TOKEN_EXPIRED: {
        title: "Link abgelaufen",
        body: "Der Bestätigungslink ist abgelaufen. Ihre Reservierung wurde automatisch storniert. Bitte buchen Sie erneut.",
      },
      ALREADY_VERIFIED: {
        title: "Bereits bestätigt",
        body: "Diese Reservierung wurde bereits bestätigt.",
      },
      ALREADY_CANCELLED: {
        title: "Reservierung storniert",
        body: "Diese Reservierung wurde in der Zwischenzeit storniert und kann nicht mehr bestätigt werden. Bitte buchen Sie erneut oder rufen Sie das Restaurant an.",
      },
      TOKEN_INVALID: {
        title: "Ungültiger Link",
        body: "Der Bestätigungslink ist ungültig. Bitte überprüfen Sie den Link in Ihrer E-Mail.",
      },
      NETWORK: {
        title: "Verbindung fehlgeschlagen",
        body: "Die Reservierung konnte nicht geladen oder bestätigt werden. Bitte laden Sie die Seite erneut.",
      },
    } satisfies Record<Failure, { title: string; body: string }>,
  },
  en: {
    verifying: "Loading your reservation…",
    confirmTitle: "Confirm your reservation",
    confirmBody: "Please confirm your reservation with one click.",
    confirmButton: "Confirm now",
    confirming: "Confirming…",
    persons: (n: number) => (n === 1 ? "1 guest" : `${n} guests`),
    at: (time: string) => time,
    noTokenTitle: "Invalid link",
    noTokenBody: "No confirmation token was provided.",
    emailConfirmed: "E-mail confirmed!",
    reservationConfirmed: "Reservation confirmed!",
    pendingBody:
      "Your e-mail address has been confirmed. The restaurant will review your request shortly and you will receive another e-mail with the confirmation.",
    confirmedBody:
      "Your reservation has been confirmed. You will receive a confirmation by e-mail shortly.",
    backToBooking: "Back to the booking page",
    newBooking: "New reservation",
    failures: {
      TOKEN_EXPIRED: {
        title: "Link expired",
        body: "The confirmation link has expired and your reservation was cancelled automatically. Please book again.",
      },
      ALREADY_VERIFIED: {
        title: "Already confirmed",
        body: "This reservation has already been confirmed.",
      },
      ALREADY_CANCELLED: {
        title: "Reservation cancelled",
        body: "This reservation was cancelled in the meantime and can no longer be confirmed. Please book again or call the restaurant.",
      },
      TOKEN_INVALID: {
        title: "Invalid link",
        body: "The confirmation link is not valid. Please check the link in your e-mail.",
      },
      NETWORK: {
        title: "Connection failed",
        body: "The reservation could not be loaded or confirmed. Please reload the page.",
      },
    } satisfies Record<Failure, { title: string; body: string }>,
  },
} as const;

/**
 * Link back to the booking page. On the restaurant's own address
 * (`<slug>.platzeo.de` or its own name) the booking page is `/` — `/<slug>`
 * would be rewritten to a 404 by proxy.ts — while on root hosts (localhost,
 * platzeo.de), where this page is `/<slug>/verify`, it is `/<slug>`.
 * useSyncExternalStore keeps the server render (`/<slug>`) hydration-safe.
 */
const subscribeNoop = () => () => {};
function useBookingPageHref(slug: string, linkLang: BookingLang | null): string {
  const fallback = `/${slug}`;
  const path = useSyncExternalStore(
    subscribeNoop,
    () => (window.location.pathname.startsWith(`${fallback}/`) ? fallback : "/"),
    () => fallback,
  );
  // The language the guest booked in travels on: the booking page reads
  // `?lang=` like this page does (S2CB-01).
  return linkLang ? `${path}?lang=${linkLang}` : path;
}

function failureFor(result: VerifyResult | null): Failure {
  const code = result?.code;
  if (
    code === "TOKEN_EXPIRED" ||
    code === "ALREADY_VERIFIED" ||
    code === "ALREADY_CANCELLED" ||
    code === "NETWORK"
  ) {
    return code;
  }
  return "TOKEN_INVALID";
}

/** "2026-10-16" → "Freitag, 16. Oktober 2026" / "Friday, 16 October 2026". */
function longDate(date: string, lang: BookingLang): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

const cardClass =
  "max-w-md mx-auto bg-[var(--color-surface-container-lowest)] rounded-xl p-8 text-center";
const cardStyle = { boxShadow: "var(--shadow-ambient)" } as const;
// Primary CTA: `.gradient-primary` so the restaurant's buttonStyle
// (outlined / soft) and cornerRadius overrides from the scoped CSS apply.
const ctaClass =
  "inline-flex items-center justify-center h-10 pointer-coarse:h-11 px-5 rounded-lg text-sm font-medium gradient-primary text-[var(--color-on-primary)] hover:opacity-90 transition-opacity";
const tertiaryClass =
  "inline-flex items-center justify-center h-10 pointer-coarse:h-11 px-5 rounded-lg text-sm font-medium text-[var(--color-primary-text)] hover:bg-[var(--color-surface-container-low)] transition-colors";

export function VerifyClient({ slug, token, lang, linkLang }: VerifyClientProps) {
  const t = getBookingStrings(lang);
  const s = STRINGS[lang];
  const bookingHref = useBookingPageHref(slug, linkLang);

  const [loading, setLoading] = useState(!!token);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  // One look per token and mount (React strict mode re-runs effects in dev).
  const requestedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!token || requestedFor.current === token) return;
    requestedFor.current = token;

    // Looks only: this request changes nothing.
    fetch(`/api/booking/${slug}/verify?token=${encodeURIComponent(token)}`)
      .then((res) => res.json())
      .then((data: VerifyResult) => setResult(data))
      .catch(() => setResult({ valid: false, code: "NETWORK" }))
      .finally(() => setLoading(false));
  }, [slug, token]);

  function confirm() {
    if (!token || confirming) return;
    setConfirming(true);
    fetch(`/api/booking/${slug}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((res) => res.json())
      .then((data: VerifyResult) => setResult(data))
      .catch(() => setResult({ valid: false, code: "NETWORK" }))
      .finally(() => setConfirming(false));
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 flex flex-col items-center gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-[var(--color-outline)]" />
        <p className="text-sm text-[var(--color-on-surface-variant)]">{s.verifying}</p>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="max-w-xl mx-auto px-6 py-10">
        <div className={cardClass} style={cardStyle}>
          <div className="w-16 h-16 rounded-full bg-[var(--color-error-container)] flex items-center justify-center mx-auto mb-4">
            <X className="w-8 h-8 text-[var(--color-on-error-container)]" />
          </div>
          <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">
            {s.noTokenTitle}
          </h2>
          <p className="text-sm text-[var(--color-on-surface-variant)]">{s.noTokenBody}</p>
          {/* G-28: a dead link is not a dead end. */}
          <a href={bookingHref} className={`${tertiaryClass} mt-6`}>
            {s.backToBooking}
          </a>
        </div>
      </div>
    );
  }

  if (result?.valid && result.status === "awaiting_confirmation") {
    const r = result.reservation;
    return (
      <div className="max-w-xl mx-auto px-6 py-10">
        <div className={cardClass} style={cardStyle}>
          <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">
            {s.confirmTitle}
          </h2>
          {r && (
            <p className="text-base font-medium text-[var(--color-on-surface)] mb-2">
              {longDate(r.date, lang)}
              <br />
              {s.at(r.time)}, {s.persons(r.partySize)}
            </p>
          )}
          <p className="text-sm text-[var(--color-on-surface-variant)]">{s.confirmBody}</p>
          <button
            type="button"
            onClick={confirm}
            disabled={confirming}
            className={`${ctaClass} mt-6 min-h-11 cursor-pointer disabled:opacity-70 disabled:cursor-wait`}
          >
            {confirming ? s.confirming : s.confirmButton}
          </button>
        </div>
      </div>
    );
  }

  if (result?.valid) {
    const isPending = result.status === "pending";
    return (
      <div className="max-w-xl mx-auto px-6 py-10">
        <div className={cardClass} style={cardStyle}>
          <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center mx-auto mb-4">
            <Check className="w-8 h-8 text-[var(--color-on-primary)]" />
          </div>
          <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">
            {isPending ? s.emailConfirmed : s.reservationConfirmed}
          </h2>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            {isPending ? s.pendingBody : s.confirmedBody}
          </p>
          <a href={bookingHref} className={`${tertiaryClass} mt-6`}>
            {s.backToBooking}
          </a>
        </div>
      </div>
    );
  }

  const failure = failureFor(result);
  // Known code → our (richer) local text; unknown code → the server's own
  // localised message, falling back to the generic invalid-link text.
  const isKnownCode = !result || result.code === failure;
  const body = isKnownCode
    ? s.failures[failure].body
    : result.error || result.message || s.failures.TOKEN_INVALID.body;

  return (
    <div className="max-w-xl mx-auto px-6 py-10">
      <div className={cardClass} style={cardStyle}>
        <div className="w-16 h-16 rounded-full bg-[var(--color-error-container)] flex items-center justify-center mx-auto mb-4">
          {failure === "TOKEN_EXPIRED" ? (
            <Clock className="w-8 h-8 text-[var(--color-on-error-container)]" />
          ) : (
            <X className="w-8 h-8 text-[var(--color-on-error-container)]" />
          )}
        </div>
        <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">
          {s.failures[failure].title}
        </h2>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{body}</p>
        {failure === "TOKEN_EXPIRED" && (
          <a href={bookingHref} className={`${ctaClass} mt-6`}>
            {s.newBooking}
          </a>
        )}
        {failure === "ALREADY_VERIFIED" && (
          <a href={bookingHref} className={`${tertiaryClass} mt-6`}>
            {t.anotherBooking}
          </a>
        )}
        {/* G-28: every other failure leads back to the booking page too. */}
        {failure !== "TOKEN_EXPIRED" && failure !== "ALREADY_VERIFIED" && (
          <a href={bookingHref} className={`${tertiaryClass} mt-6`}>
            {s.backToBooking}
          </a>
        )}
      </div>
    </div>
  );
}
