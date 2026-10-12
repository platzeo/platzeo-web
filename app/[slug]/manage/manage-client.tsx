"use client";

// Client half of /[slug]/manage: loads the booking behind the e-mailed
// token (a table reservation, an activity booking or an event sign-up),
// shows it and offers cancellation. Colours come exclusively from the
// booking CSS variables set by the server page (page.tsx) so the restaurant's
// theme (light / dark / auto, primary colour, font, corner radius, custom
// CSS) applies here exactly as on the booking page.

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarDays,
  Check,
  ClipboardList,
  Clock,
  Loader2,
  MapPin,
  PartyPopper,
  Phone,
  Users,
  X,
} from "lucide-react";
import {
  getBookingStrings,
  translateBookingError,
  type BookingLang,
} from "@/lib/booking-i18n";
import { formatRestaurantAddress } from "@/lib/restaurant-address";
import { eventPriceLine, formatEventTimes } from "@/components/booking/event-format";

export interface ManageRestaurantInfo {
  /** The restaurant's name (the page's headline may be its own text). */
  name: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
}

export type ManageKind = "reservation" | "resource" | "event";

/** Query parameter of the API for each kind (lib/manage-links.ts). */
const TOKEN_PARAM: Record<ManageKind, string> = {
  reservation: "token",
  resource: "resource_token",
  event: "event_token",
};

interface ManageClientProps {
  slug: string;
  kind: ManageKind;
  token: string | null;
  lang: BookingLang;
  /** The language the link carried (`?lang=`), null when it followed the restaurant. */
  linkLang: BookingLang | null;
  restaurant: ManageRestaurantInfo;
}

interface ManageData {
  kind?: ManageKind;
  reservation?: {
    id: string;
    date: string;
    time: string;
    partySize: number;
    durationMinutes: number;
    status: string;
    /** Cancelled because the restaurant turned the request down. */
    declined?: boolean;
    occasion: string | null;
    notes: string | null;
    customFields?: { label: string; value: string }[] | null;
  };
  /** An activity booking. */
  booking?: {
    id: string;
    resourceName: string;
    date: string;
    time: string;
    endTime: string;
    partySize: number;
    status: string;
    notes: string | null;
    priceCents: number | null;
    cancellationHours: number | null;
  };
  /** An event sign-up. */
  signup?: {
    id: string;
    eventTitle: string;
    date: string;
    time: string;
    /** Start and end as instants; absent in answers of an older server. */
    startsAt?: string;
    endsAt?: string;
    partySize: number;
    status: string;
    notes: string | null;
    priceCents: number | null;
  };
  guest: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
  } | null;
  table?: { name: string } | null;
  /** The guest may still cancel online (the server decides, see cancelRefusal). */
  canCancel?: boolean;
}

/** What the page shows, whatever kind of booking it is. */
interface ManageView {
  status: string;
  /** A request the restaurant turned down; only a table reservation can be one. */
  declined?: boolean;
  /** Activity or event name; a table reservation has none. */
  subject: { label: string; value: string } | null;
  date: string;
  time: string;
  /** The time as it is shown, where `time` plus "Uhr" would not do (an event with its end). */
  timeText?: string;
  /** "49,90 € pro Person, zahlbar vor Ort" for an event with a price. */
  price?: string | null;
  partySize: number;
  occasion: string | null;
  notes: string | null;
  customFields: { label: string; value: string }[];
  cancellationHours: number | null;
}

function viewOf(data: ManageData, s: { activity: string; event: string }, lang: BookingLang): ManageView | null {
  if (data.booking) {
    const b = data.booking;
    return {
      status: b.status,
      subject: { label: s.activity, value: b.resourceName },
      date: b.date,
      time: `${b.time}–${b.endTime}`,
      partySize: b.partySize,
      occasion: null,
      notes: b.notes,
      customFields: [],
      cancellationHours: b.cancellationHours,
    };
  }
  if (data.signup) {
    const e = data.signup;
    return {
      status: e.status,
      subject: { label: s.event, value: e.eventTitle },
      date: e.date,
      time: e.time,
      // With the end, as on the card and in the mail (V2G-501).
      timeText: e.startsAt && e.endsAt ? formatEventTimes(e.startsAt, e.endsAt, lang) : undefined,
      price: eventPriceLine(e.priceCents, lang, "commitment"),
      partySize: e.partySize,
      occasion: null,
      notes: e.notes,
      customFields: [],
      cancellationHours: null,
    };
  }
  if (data.reservation) {
    const r = data.reservation;
    return {
      status: r.status,
      declined: r.status === "cancelled" && r.declined === true,
      subject: null,
      date: r.date,
      // The database returns "17:00:00"; a guest reads "17:00".
      time: r.time.slice(0, 5),
      partySize: r.partySize,
      occasion: r.occasion,
      notes: r.notes,
      customFields: (r.customFields ?? []).filter(
        (f) => f && typeof f.value === "string" && f.value.trim() !== "",
      ),
      cancellationHours: null,
    };
  }
  return null;
}

type StatusKey = "confirmed" | "pending" | "seated" | "completed" | "cancelled" | "no_show";

const STATUS_COLORS: Record<StatusKey, string> = {
  confirmed: "var(--color-status-confirmed)",
  pending: "var(--color-status-pending)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-status-no-show)",
};

// Page-specific strings; everything that exists in lib/booking-i18n
// (summary labels, "Person(en)", "Uhr", "Weitere Reservierung") is taken
// from there so the wording stays identical to the booking page.
const STRINGS = {
  de: {
    loading: "Wird geladen…",
    noToken: "Kein gültiger Link. Bitte verwenden Sie den Link aus Ihrer Bestätigungs-E-Mail.",
    otherRestaurant:
      "Dieser Link gehört nicht zu diesem Restaurant. Bitte öffnen Sie ihn genau so, wie er in Ihrer E-Mail steht.",
    invalidTitle: "Link ungültig",
    details: {
      reservation: "Reservierungsdetails",
      resource: "Buchungsdetails",
      event: "Ihre Anmeldung",
    } satisfies Record<ManageKind, string>,
    activity: "Aktivität",
    event: "Veranstaltung",
    price: "Preis",
    backToBooking: "Zur Buchungsseite",
    tooLate: (hours: number | null) =>
      hours && hours > 0
        ? `Eine Stornierung ist online nur bis ${hours} ${hours === 1 ? "Stunde" : "Stunden"} vor dem Termin möglich. Bitte rufen Sie das Restaurant an.`
        : "Eine Stornierung ist online nicht mehr möglich. Bitte rufen Sie das Restaurant an.",
    contact: "Kontaktdaten",
    restaurant: "Restaurant",
    moreDetails: "Weitere Angaben",
    status: {
      confirmed: "Bestätigt",
      pending: "Ausstehend",
      seated: "Vor Ort",
      completed: "Abgeschlossen",
      cancelled: "Storniert",
      no_show: "Nicht erschienen",
    } satisfies Record<StatusKey, string>,
    declined: "Anfrage abgelehnt",
    declinedBody:
      "Das Restaurant konnte Ihre Anfrage für diesen Termin leider nicht annehmen. Es wurde keine Reservierung für Sie eingetragen.",
    cancel: {
      reservation: "Reservierung stornieren",
      resource: "Buchung stornieren",
      event: "Anmeldung stornieren",
    } satisfies Record<ManageKind, string>,
    cancelConfirmTitle: {
      reservation: "Reservierung wirklich stornieren?",
      resource: "Buchung wirklich stornieren?",
      event: "Anmeldung wirklich stornieren?",
    } satisfies Record<ManageKind, string>,
    cancelConfirmBody:
      "Diese Aktion kann nicht rückgängig gemacht werden. Sie erhalten eine Bestätigung per E-Mail.",
    keep: "Abbrechen",
    cancelYes: "Ja, stornieren",
    cancelling: "Wird storniert…",
    cancelledTitle: {
      reservation: "Reservierung storniert",
      resource: "Buchung storniert",
      event: "Anmeldung storniert",
    } satisfies Record<ManageKind, string>,
    cancelledBody: "Die Stornierung ist eingegangen. Sie erhalten eine Bestätigung per E-Mail.",
    footer: "Bei Fragen kontaktieren Sie bitte direkt das Restaurant.",
  },
  en: {
    loading: "Loading…",
    noToken: "This link is not valid. Please use the link from your confirmation e-mail.",
    otherRestaurant:
      "This link does not belong to this restaurant. Please open it exactly as it appears in your e-mail.",
    invalidTitle: "Invalid link",
    details: {
      reservation: "Reservation details",
      resource: "Booking details",
      event: "Your sign-up",
    } satisfies Record<ManageKind, string>,
    activity: "Activity",
    event: "Event",
    price: "Price",
    backToBooking: "To the booking page",
    tooLate: (hours: number | null) =>
      hours && hours > 0
        ? `Online cancellation is only possible up to ${hours} ${hours === 1 ? "hour" : "hours"} before the start. Please call the restaurant.`
        : "Online cancellation is no longer possible. Please call the restaurant.",
    contact: "Contact details",
    restaurant: "Restaurant",
    moreDetails: "Additional details",
    status: {
      confirmed: "Confirmed",
      pending: "Pending",
      seated: "Seated",
      completed: "Completed",
      cancelled: "Cancelled",
      no_show: "No-show",
    } satisfies Record<StatusKey, string>,
    declined: "Request declined",
    declinedBody:
      "Unfortunately the restaurant could not accept your request for this date. No reservation has been made for you.",
    cancel: {
      reservation: "Cancel reservation",
      resource: "Cancel booking",
      event: "Cancel sign-up",
    } satisfies Record<ManageKind, string>,
    cancelConfirmTitle: {
      reservation: "Really cancel this reservation?",
      resource: "Really cancel this booking?",
      event: "Really cancel this sign-up?",
    } satisfies Record<ManageKind, string>,
    cancelConfirmBody: "This cannot be undone. You will receive a confirmation by e-mail.",
    keep: "Keep it",
    cancelYes: "Yes, cancel",
    cancelling: "Cancelling…",
    cancelledTitle: {
      reservation: "Reservation cancelled",
      resource: "Booking cancelled",
      event: "Sign-up cancelled",
    } satisfies Record<ManageKind, string>,
    cancelledBody: "Your cancellation has been received. You will receive a confirmation by e-mail.",
    footer: "If you have any questions, please contact the restaurant directly.",
  },
} as const;

function formatDate(dateStr: string, lang: BookingLang): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Link back to the booking page. On the tenant host (`<slug>.platzeo.de`)
 * the booking page is `/` — `/<slug>` would be rewritten to a 404 by
 * proxy.ts — while on root hosts (localhost, platzeo.de) it is `/<slug>`.
 * useSyncExternalStore keeps the server render (`/<slug>`) hydration-safe.
 */
const subscribeNoop = () => () => {};
function useBookingPageHref(slug: string, linkLang: BookingLang | null): string {
  const fallback = `/${slug}`;
  const path = useSyncExternalStore(
    subscribeNoop,
    () =>
      window.location.hostname.toLowerCase().startsWith(`${slug.toLowerCase()}.`)
        ? "/"
        : fallback,
    () => fallback,
  );
  // The language the guest booked in travels on: the booking page reads
  // `?lang=` like this page does (S2CB-01).
  return linkLang ? `${path}?lang=${linkLang}` : path;
}

const cardClass = "bg-[var(--color-surface-container-lowest)] rounded-xl p-6";
const cardStyle = { boxShadow: "var(--shadow-ambient)" } as const;

function DetailRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-4">
      <div className="w-10 h-10 rounded-lg bg-[var(--color-surface-container-low)] flex items-center justify-center flex-shrink-0 text-[var(--color-on-surface-variant)]">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-[var(--color-on-surface-variant)] font-semibold">
          {label}
        </p>
        <p className="text-sm font-semibold text-[var(--color-on-surface)] break-words">{value}</p>
      </div>
    </div>
  );
}

export function ManageClient({ slug, kind, token, lang, linkLang, restaurant }: ManageClientProps) {
  const t = getBookingStrings(lang);
  const s = STRINGS[lang];
  const bookingHref = useBookingPageHref(slug, linkLang);

  const [data, setData] = useState<ManageData | null>(null);
  const [loading, setLoading] = useState(!!token);
  const [error, setError] = useState<string | null>(token ? null : s.noToken);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    fetch(`/api/booking/${slug}/manage?${TOKEN_PARAM[kind]}=${encodeURIComponent(token)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw body;
        setData(body as ManageData);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // This page only renders for a restaurant that exists, so "not
        // found" here means the link was opened on another restaurant's
        // address (VG-13).
        const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
        setError(code === "RESTAURANT_NOT_FOUND" ? s.otherRestaurant : translateBookingError(err, lang));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [slug, kind, token, lang, s.otherRestaurant]);

  async function handleCancel() {
    if (!token) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, kind, action: "cancel" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw body;
      }
      setCancelled(true);
      setShowCancelConfirm(false);
      setData((d) =>
        d
          ? {
              ...d,
              canCancel: false,
              reservation: d.reservation && { ...d.reservation, status: "cancelled" },
              booking: d.booking && { ...d.booking, status: "cancelled" },
              signup: d.signup && { ...d.signup, status: "cancelled" },
            }
          : d,
      );
    } catch (err: unknown) {
      setCancelError(translateBookingError(err, lang));
    } finally {
      setCancelling(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16 flex items-center justify-center gap-3 text-[var(--color-on-surface-variant)]">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">{s.loading}</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="max-w-xl mx-auto px-6 py-10">
        <div className={`${cardClass} p-8 text-center`} style={cardStyle}>
          <div className="w-16 h-16 rounded-full bg-[var(--color-error-container)] flex items-center justify-center mx-auto mb-4">
            <X className="w-8 h-8 text-[var(--color-on-error-container)]" />
          </div>
          <h2 className="font-display text-xl font-semibold text-[var(--color-on-surface)] mb-2">
            {s.invalidTitle}
          </h2>
          <p className="text-sm text-[var(--color-on-surface-variant)]">{error}</p>
          {/* A dead link is not a dead end: the booking page is one tap away. */}
          <a
            href={bookingHref}
            className="inline-flex items-center mt-5 pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline"
          >
            {s.backToBooking}
          </a>
        </div>
      </div>
    );
  }

  const view = data ? viewOf(data, s, lang) : null;
  if (!data || !view) return null;

  const { guest } = data;
  const reservation = view;
  const statusKey = (view.status in STATUS_COLORS ? view.status : "confirmed") as StatusKey;
  const statusColor = STATUS_COLORS[statusKey];
  const stillOpen = ["pending", "confirmed"].includes(view.status) && !cancelled;
  // The server says whether cancelling online is still possible (before the
  // start, and for activities before their deadline).
  const canCancel = stillOpen && data.canCancel !== false;
  const tooLate = stillOpen && data.canCancel === false;
  const customFields = view.customFields;
  const restaurantAddress = formatRestaurantAddress(restaurant.address, restaurant.city);
  const time = view.timeText ?? `${view.time} ${t.timesUhr}`.trim();

  return (
    <div className="max-w-xl mx-auto px-6 py-8">
      {cancelled && (
        <div className={`${cardClass} mb-4 flex items-start gap-4`} style={cardStyle}>
          <div className="w-10 h-10 rounded-full bg-[var(--color-error-container)] flex items-center justify-center flex-shrink-0">
            <Check className="w-5 h-5 text-[var(--color-on-error-container)]" />
          </div>
          <div>
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">{s.cancelledTitle[kind]}</h3>
            <p className="text-sm text-[var(--color-on-surface-variant)]">{s.cancelledBody}</p>
          </div>
        </div>
      )}

      {/* Reservation details */}
      <div className={`${cardClass} mb-4`} style={cardStyle}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-6">
          <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
            {s.details[kind]}
          </h2>
          {/* Plain text with a dot in the status colour, no pill (G-33). */}
          <span className="inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap text-[var(--color-on-surface)]">
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: statusColor }}
            />
            {view.declined ? s.declined : s.status[statusKey]}
          </span>
        </div>
        {view.declined && (
          <p className="text-sm text-[var(--color-on-surface-variant)] -mt-2 mb-6">{s.declinedBody}</p>
        )}

        <div className="space-y-4">
          {view.subject && (
            <DetailRow
              icon={<PartyPopper className="w-5 h-5" />}
              label={view.subject.label}
              value={view.subject.value}
            />
          )}
          <DetailRow
            icon={<CalendarDays className="w-5 h-5" />}
            label={t.summaryDate}
            value={formatDate(reservation.date, lang)}
          />
          <DetailRow icon={<Clock className="w-5 h-5" />} label={t.summaryTime} value={time} />
          <DetailRow
            icon={<Users className="w-5 h-5" />}
            label={t.summaryPersons}
            value={`${reservation.partySize} ${reservation.partySize === 1 ? t.person : t.persons}`}
          />
          {view.price && (
            <DetailRow icon={<Banknote className="w-5 h-5" />} label={s.price} value={view.price} />
          )}
          {reservation.occasion && (
            <DetailRow
              icon={<PartyPopper className="w-5 h-5" />}
              label={t.summaryOccasion}
              value={reservation.occasion}
            />
          )}

          {reservation.notes && (
            <div className="pt-3 border-t border-[var(--color-outline-variant)]/40">
              <p className="text-xs text-[var(--color-on-surface-variant)] font-semibold mb-1">
                {t.notesLabel}
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)] whitespace-pre-line [overflow-wrap:anywhere]">
                {reservation.notes}
              </p>
            </div>
          )}

          {customFields.length > 0 && (
            <div className="pt-3 border-t border-[var(--color-outline-variant)]/40">
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-on-surface-variant)] font-semibold mb-2">
                <ClipboardList className="w-3.5 h-3.5" />
                {s.moreDetails}
              </div>
              <dl className="space-y-1.5 text-sm">
                {customFields.map((f, i) => (
                  // A label or an answer may be one long word (up to 100 and
                  // 500 characters). Both wrap inside the card: the answer
                  // keeps its width up to 60 % of the row, the label takes
                  // the rest. A flex item does not shrink below its longest
                  // word otherwise, and the page grew to 2534 px on a phone.
                  <div key={`${f.label}-${i}`} className="flex justify-between gap-4">
                    <dt className="min-w-0 text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{f.label}</dt>
                    <dd className="max-w-[60%] flex-shrink-0 font-medium text-[var(--color-on-surface)] text-right [overflow-wrap:anywhere]">
                      {f.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* Guest */}
      {guest && (
      <div className={`${cardClass} mb-4`} style={cardStyle}>
        <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-4">{s.contact}</h3>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <span className="flex-shrink-0 whitespace-nowrap text-[var(--color-on-surface-variant)]">{t.summaryName}</span>
            <span className="min-w-0 font-medium text-[var(--color-on-surface)] text-right [overflow-wrap:anywhere]">
              {guest.firstName} {guest.lastName}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="flex-shrink-0 whitespace-nowrap text-[var(--color-on-surface-variant)]">{t.summaryEmail}</span>
            <span className="min-w-0 font-medium text-[var(--color-on-surface)] text-right [overflow-wrap:anywhere]">
              {guest.email}
            </span>
          </div>
          {guest.phone && (
            <div className="flex justify-between gap-4">
              <span className="flex-shrink-0 whitespace-nowrap text-[var(--color-on-surface-variant)]">{t.summaryPhone}</span>
              <span className="min-w-0 font-medium text-[var(--color-on-surface)] text-right [overflow-wrap:anywhere]">{guest.phone}</span>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Restaurant */}
      {(restaurant.name || restaurantAddress || restaurant.phone) && (
        <div className={`${cardClass} mb-6`} style={cardStyle}>
          <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-4">{s.restaurant}</h3>
          <div className="space-y-3">
            {/* By its name: the headline above may be the restaurant's own
                greeting, and a guest with several bookings must know whose
                page this is. */}
            {restaurant.name && (
              <p className="text-sm font-semibold text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                {restaurant.name}
              </p>
            )}
            {restaurantAddress && (
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[var(--color-outline)] mt-0.5 flex-shrink-0" />
                <span className="text-sm text-[var(--color-on-surface-variant)]">{restaurantAddress}</span>
              </div>
            )}
            {restaurant.phone && (
              <div className="flex items-center gap-3">
                <Phone className="w-4 h-4 text-[var(--color-outline)] flex-shrink-0" />
                <a
                  href={`tel:${restaurant.phone.replace(/[^0-9+]/g, "")}`}
                  className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary-text)] hover:underline"
                >
                  {restaurant.phone}
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Too late to cancel online: say so, the phone number is right above. */}
      {tooLate && (
        <p className="text-sm text-[var(--color-on-surface-variant)] text-center" role="status">
          {s.tooLate(view.cancellationHours)}
        </p>
      )}

      {/* Cancellation */}
      {canCancel && (
        !showCancelConfirm ? (
          <button
            type="button"
            onClick={() => setShowCancelConfirm(true)}
            className="w-full py-3 rounded-xl text-sm font-semibold bg-[var(--color-error-container)] text-[var(--color-on-error-container)] hover:opacity-90 transition-opacity cursor-pointer"
          >
            {s.cancel[kind]}
          </button>
        ) : (
          <div
            className={`${cardClass} border border-[var(--color-error)]/30`}
            style={cardStyle}
          >
            <div className="flex items-start gap-3 mb-4">
              <AlertTriangle className="w-5 h-5 text-[var(--color-error)] flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">
                  {s.cancelConfirmTitle[kind]}
                </h3>
                <p className="text-sm text-[var(--color-on-surface-variant)]">{s.cancelConfirmBody}</p>
              </div>
            </div>
            {cancelError && (
              <p className="text-sm text-[var(--color-error)] mb-4" role="alert">
                {cancelError}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowCancelConfirm(false)}
                disabled={cancelling}
                className="flex-1 py-2.5 pointer-coarse:min-h-11 rounded-lg text-sm font-medium text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {s.keep}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={cancelling}
                className="flex-1 py-2.5 pointer-coarse:min-h-11 rounded-lg text-sm font-semibold text-[var(--color-on-error)] bg-[var(--color-error)] hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {cancelling ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {s.cancelling}
                  </>
                ) : (
                  s.cancelYes
                )}
              </button>
            </div>
          </div>
        )
      )}

      <div className="mt-6 text-center">
        <a href={bookingHref} className="inline-flex items-center pointer-coarse:min-h-11 text-sm font-medium text-[var(--color-primary-text)] hover:underline">
          {t.anotherBooking}
        </a>
      </div>

      <p className="text-xs text-[var(--color-on-surface-variant)] text-center mt-8">{s.footer}</p>
    </div>
  );
}
