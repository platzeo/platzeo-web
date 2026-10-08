"use client";

// Client half of /[slug]/manage: loads the reservation behind the e-mailed
// token, shows it and offers cancellation. Colours come exclusively from the
// booking CSS variables set by the server page (page.tsx) so the restaurant's
// theme (light / dark / auto, primary colour, font, corner radius, custom
// CSS) applies here exactly as on the booking page.

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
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

export interface ManageRestaurantInfo {
  address: string | null;
  city: string | null;
  phone: string | null;
}

interface ManageClientProps {
  slug: string;
  token: string | null;
  lang: BookingLang;
  restaurant: ManageRestaurantInfo;
}

interface ManageData {
  reservation: {
    id: string;
    date: string;
    time: string;
    partySize: number;
    durationMinutes: number;
    status: string;
    occasion: string | null;
    notes: string | null;
    customFields?: { label: string; value: string }[] | null;
    source: string;
    createdAt: string;
  };
  guest: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
  };
  table: { name: string } | null;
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
    loading: "Reservierung wird geladen…",
    noToken: "Kein gültiger Link. Bitte verwenden Sie den Link aus Ihrer Bestätigungs-E-Mail.",
    invalidTitle: "Link ungültig",
    details: "Reservierungsdetails",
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
    cancel: "Reservierung stornieren",
    cancelConfirmTitle: "Reservierung wirklich stornieren?",
    cancelConfirmBody:
      "Diese Aktion kann nicht rückgängig gemacht werden. Sie erhalten eine Bestätigung per E-Mail.",
    keep: "Abbrechen",
    cancelYes: "Ja, stornieren",
    cancelling: "Wird storniert…",
    cancelledTitle: "Reservierung storniert",
    cancelledBody:
      "Ihre Reservierung wurde erfolgreich storniert. Sie erhalten eine Bestätigung per E-Mail.",
    footer: "Bei Fragen kontaktieren Sie bitte direkt das Restaurant.",
  },
  en: {
    loading: "Loading your reservation…",
    noToken: "This link is not valid. Please use the link from your confirmation e-mail.",
    invalidTitle: "Invalid link",
    details: "Reservation details",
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
    cancel: "Cancel reservation",
    cancelConfirmTitle: "Really cancel this reservation?",
    cancelConfirmBody: "This cannot be undone. You will receive a confirmation by e-mail.",
    keep: "Keep reservation",
    cancelYes: "Yes, cancel",
    cancelling: "Cancelling…",
    cancelledTitle: "Reservation cancelled",
    cancelledBody:
      "Your reservation has been cancelled. You will receive a confirmation by e-mail.",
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
function useBookingPageHref(slug: string): string {
  const fallback = `/${slug}`;
  return useSyncExternalStore(
    subscribeNoop,
    () =>
      window.location.hostname.toLowerCase().startsWith(`${slug.toLowerCase()}.`)
        ? "/"
        : fallback,
    () => fallback,
  );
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
        <p className="text-xs text-[var(--color-outline)] uppercase tracking-wider font-medium">
          {label}
        </p>
        <p className="text-sm font-semibold text-[var(--color-on-surface)] break-words">{value}</p>
      </div>
    </div>
  );
}

export function ManageClient({ slug, token, lang, restaurant }: ManageClientProps) {
  const t = getBookingStrings(lang);
  const s = STRINGS[lang];
  const bookingHref = useBookingPageHref(slug);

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

    fetch(`/api/booking/${slug}/manage?token=${encodeURIComponent(token)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw body;
        setData(body as ManageData);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(translateBookingError(err, lang));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [slug, token, lang]);

  async function handleCancel() {
    if (!token) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "cancel" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw body;
      }
      setCancelled(true);
      setShowCancelConfirm(false);
      setData((d) =>
        d ? { ...d, reservation: { ...d.reservation, status: "cancelled" } } : d,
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
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { reservation, guest } = data;
  const statusKey = (reservation.status in STATUS_COLORS ? reservation.status : "confirmed") as StatusKey;
  const statusColor = STATUS_COLORS[statusKey];
  const canCancel = ["pending", "confirmed"].includes(reservation.status) && !cancelled;
  const customFields = (reservation.customFields ?? []).filter(
    (f) => f && typeof f.value === "string" && f.value.trim() !== "",
  );
  const restaurantAddress = formatRestaurantAddress(restaurant.address, restaurant.city);
  // The database returns "17:00:00"; a guest reads "17:00 Uhr".
  const time = `${reservation.time.slice(0, 5)} ${t.timesUhr}`.trim();

  return (
    <div className="max-w-xl mx-auto px-6 py-8">
      {cancelled && (
        <div className={`${cardClass} mb-4 flex items-start gap-4`} style={cardStyle}>
          <div className="w-10 h-10 rounded-full bg-[var(--color-error-container)] flex items-center justify-center flex-shrink-0">
            <Check className="w-5 h-5 text-[var(--color-on-error-container)]" />
          </div>
          <div>
            <h3 className="font-semibold text-[var(--color-on-surface)] mb-1">{s.cancelledTitle}</h3>
            <p className="text-sm text-[var(--color-on-surface-variant)]">{s.cancelledBody}</p>
          </div>
        </div>
      )}

      {/* Reservation details */}
      <div className={`${cardClass} mb-4`} style={cardStyle}>
        <div className="flex items-center justify-between gap-3 mb-6">
          <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)]">
            {s.details}
          </h2>
          <span
            className="text-xs font-semibold px-3 py-1.5 rounded-full whitespace-nowrap"
            style={{
              color: `color-mix(in srgb, ${statusColor} 70%, var(--color-on-surface))`,
              backgroundColor: `color-mix(in srgb, ${statusColor} 14%, transparent)`,
            }}
          >
            {s.status[statusKey]}
          </span>
        </div>

        <div className="space-y-4">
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
          {reservation.occasion && (
            <DetailRow
              icon={<PartyPopper className="w-5 h-5" />}
              label={t.summaryOccasion}
              value={reservation.occasion}
            />
          )}

          {reservation.notes && (
            <div className="pt-3 border-t border-[var(--color-outline-variant)]/40">
              <p className="text-xs text-[var(--color-outline)] uppercase tracking-wider font-medium mb-1">
                {t.notesLabel}
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)] whitespace-pre-line">
                {reservation.notes}
              </p>
            </div>
          )}

          {customFields.length > 0 && (
            <div className="pt-3 border-t border-[var(--color-outline-variant)]/40">
              <div className="flex items-center gap-1.5 text-xs text-[var(--color-outline)] uppercase tracking-wider font-medium mb-2">
                <ClipboardList className="w-3.5 h-3.5" />
                {s.moreDetails}
              </div>
              <dl className="space-y-1.5 text-sm">
                {customFields.map((f, i) => (
                  <div key={`${f.label}-${i}`} className="flex justify-between gap-4">
                    <dt className="text-[var(--color-on-surface-variant)]">{f.label}</dt>
                    <dd className="font-medium text-[var(--color-on-surface)] text-right break-words">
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
      <div className={`${cardClass} mb-4`} style={cardStyle}>
        <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-4">{s.contact}</h3>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <span className="text-[var(--color-on-surface-variant)]">{t.summaryName}</span>
            <span className="font-medium text-[var(--color-on-surface)] text-right">
              {guest.firstName} {guest.lastName}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[var(--color-on-surface-variant)]">{t.summaryEmail}</span>
            <span className="font-medium text-[var(--color-on-surface)] text-right break-all">
              {guest.email}
            </span>
          </div>
          {guest.phone && (
            <div className="flex justify-between gap-4">
              <span className="text-[var(--color-on-surface-variant)]">{t.summaryPhone}</span>
              <span className="font-medium text-[var(--color-on-surface)] text-right">{guest.phone}</span>
            </div>
          )}
        </div>
      </div>

      {/* Restaurant */}
      {(restaurantAddress || restaurant.phone) && (
        <div className={`${cardClass} mb-6`} style={cardStyle}>
          <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-4">{s.restaurant}</h3>
          <div className="space-y-3">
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
                  href={`tel:${restaurant.phone}`}
                  className="text-sm text-[var(--color-primary-text)] hover:underline"
                >
                  {restaurant.phone}
                </a>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cancellation */}
      {canCancel && (
        !showCancelConfirm ? (
          <button
            type="button"
            onClick={() => setShowCancelConfirm(true)}
            className="w-full py-3 rounded-xl text-sm font-semibold bg-[var(--color-error-container)] text-[var(--color-on-error-container)] hover:opacity-90 transition-opacity cursor-pointer"
          >
            {s.cancel}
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
                  {s.cancelConfirmTitle}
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
                className="flex-1 py-2.5 rounded-lg text-sm font-medium text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] transition-colors cursor-pointer disabled:opacity-50"
              >
                {s.keep}
              </button>
              <button
                type="button"
                onClick={handleCancel}
                disabled={cancelling}
                className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-[var(--color-on-error)] bg-[var(--color-error)] hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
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
        <a href={bookingHref} className="text-sm font-medium text-[var(--color-primary-text)] hover:underline">
          {t.anotherBooking}
        </a>
      </div>

      <p className="text-xs text-[var(--color-outline)] text-center mt-8">{s.footer}</p>
    </div>
  );
}
