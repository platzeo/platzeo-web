"use client";

import { useState, useEffect } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  CalendarDays,
  Clock,
  Users,
  MapPin,
  Phone,
  Check,
  X,
  Loader2,
  UtensilsCrossed,
  AlertTriangle,
} from "lucide-react";

const MONTH_NAMES = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

function formatDateDE(dateStr: string): string {
  const [year, month, day] = dateStr.split("-").map(Number);
  return `${day}. ${MONTH_NAMES[month - 1]} ${year}`;
}

const STATUS_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  confirmed: { label: "Bestätigt", color: "#14422b", bg: "#e8f5e9" },
  pending: { label: "Ausstehend", color: "#7c5800", bg: "#fff8e1" },
  seated: { label: "Vor Ort", color: "#1a5c96", bg: "#e3f2fd" },
  completed: { label: "Abgeschlossen", color: "#4a6572", bg: "#eceff1" },
  cancelled: { label: "Storniert", color: "#ba1a1a", bg: "#fdecea" },
  no_show: { label: "Nicht erschienen", color: "#ba1a1a", bg: "#fdecea" },
};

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
    source: string;
    createdAt: string;
  };
  guest: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  table: { name: string } | null;
  restaurant: {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    primaryColor: string | null;
    logoUrl: string | null;
    heroImageUrl: string | null;
    themeMode: string | null;
  };
}

export default function ManageReservationPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = params.slug as string;
  const token = searchParams.get("token");

  const [data, setData] = useState<ManageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("Kein gültiger Link. Bitte verwenden Sie den Link aus Ihrer Bestätigungs-E-Mail.");
      setLoading(false);
      return;
    }

    async function fetchReservation() {
      try {
        const res = await fetch(`/api/booking/${slug}/manage?token=${token}`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Reservierung nicht gefunden");
        }
        const result = await res.json();
        setData(result);
      } catch (err: any) {
        setError(err.message || "Ein Fehler ist aufgetreten");
      } finally {
        setLoading(false);
      }
    }

    fetchReservation();
  }, [slug, token]);

  async function handleCancel() {
    if (!token) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/booking/${slug}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "cancel" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Stornierung fehlgeschlagen");
      }
      setCancelled(true);
      setShowCancelConfirm(false);
      if (data) {
        setData({
          ...data,
          reservation: { ...data.reservation, status: "cancelled" },
        });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCancelling(false);
    }
  }

  const primaryColor = data?.restaurant?.primaryColor || "#14422b";
  const canCancel = data?.reservation && ["pending", "confirmed"].includes(data.reservation.status);

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f7f8] flex items-center justify-center">
        <div className="flex items-center gap-3 text-[#4a6572]">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm">Reservierung wird geladen…</span>
        </div>
      </div>
    );
  }

  // Error state
  if (error && !data) {
    return (
      <div className="min-h-screen bg-[#f5f7f8] flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-white rounded-xl p-8 text-center shadow-sm">
          <div className="w-16 h-16 rounded-full bg-[#fdecea] flex items-center justify-center mx-auto mb-4">
            <X className="w-8 h-8 text-[#ba1a1a]" />
          </div>
          <h1 className="text-xl font-semibold text-[#1e2528] mb-2">
            Link ungültig
          </h1>
          <p className="text-sm text-[#4a6572]">
            {error}
          </p>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { reservation, guest, restaurant } = data;
  const statusInfo = STATUS_LABELS[reservation.status] || STATUS_LABELS.confirmed;

  return (
    <div className="min-h-screen bg-[#f5f7f8]">
      {/* Header */}
      <div
        className="relative overflow-hidden"
        style={{ background: `linear-gradient(135deg, ${primaryColor}, ${primaryColor}dd)` }}
      >
        {restaurant.heroImageUrl ? (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${restaurant.heroImageUrl})` }}
          >
            <div className="absolute inset-0 bg-black/50" />
          </div>
        ) : (
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage:
                "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
              backgroundSize: "60px 60px",
            }}
          />
        )}
        <div className="relative max-w-xl mx-auto px-6 py-8 text-center">
          <div className="flex items-center justify-center gap-3 mb-2">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0 bg-white/15">
              {restaurant.logoUrl ? (
                <img src={restaurant.logoUrl} alt={restaurant.name} className="w-full h-full object-cover" />
              ) : (
                <UtensilsCrossed className="w-5 h-5 text-white" />
              )}
            </div>
            <h1 className="text-2xl font-bold text-white">
              {restaurant.name}
            </h1>
          </div>
          <p className="text-sm text-white/75">Ihre Reservierung verwalten</p>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-xl mx-auto px-6 py-8">
        {/* Cancelled success message */}
        {cancelled && (
          <div className="bg-white rounded-xl p-6 mb-6 shadow-sm flex items-start gap-4">
            <div className="w-10 h-10 rounded-full bg-[#fdecea] flex items-center justify-center flex-shrink-0">
              <Check className="w-5 h-5 text-[#ba1a1a]" />
            </div>
            <div>
              <h3 className="font-semibold text-[#1e2528] mb-1">Reservierung storniert</h3>
              <p className="text-sm text-[#4a6572]">
                Ihre Reservierung wurde erfolgreich storniert. Sie erhalten eine Bestätigung per E-Mail.
              </p>
            </div>
          </div>
        )}

        {/* Status badge */}
        <div className="bg-white rounded-xl p-6 shadow-sm mb-4">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-[#1e2528]">Reservierungsdetails</h2>
            <span
              className="text-xs font-semibold px-3 py-1.5 rounded-full"
              style={{ color: statusInfo.color, backgroundColor: statusInfo.bg }}
            >
              {statusInfo.label}
            </span>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-lg bg-[#f5f7f8] flex items-center justify-center flex-shrink-0">
                <CalendarDays className="w-5 h-5 text-[#4a6572]" />
              </div>
              <div>
                <p className="text-xs text-[#8c9196] uppercase tracking-wider font-medium">Datum</p>
                <p className="text-sm font-semibold text-[#1e2528]">{formatDateDE(reservation.date)}</p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-lg bg-[#f5f7f8] flex items-center justify-center flex-shrink-0">
                <Clock className="w-5 h-5 text-[#4a6572]" />
              </div>
              <div>
                <p className="text-xs text-[#8c9196] uppercase tracking-wider font-medium">Uhrzeit</p>
                <p className="text-sm font-semibold text-[#1e2528]">{reservation.time} Uhr</p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-lg bg-[#f5f7f8] flex items-center justify-center flex-shrink-0">
                <Users className="w-5 h-5 text-[#4a6572]" />
              </div>
              <div>
                <p className="text-xs text-[#8c9196] uppercase tracking-wider font-medium">Personen</p>
                <p className="text-sm font-semibold text-[#1e2528]">
                  {reservation.partySize} {reservation.partySize === 1 ? "Person" : "Personen"}
                </p>
              </div>
            </div>

            {reservation.occasion && (
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-lg bg-[#f5f7f8] flex items-center justify-center flex-shrink-0">
                  <span className="text-lg">🎉</span>
                </div>
                <div>
                  <p className="text-xs text-[#8c9196] uppercase tracking-wider font-medium">Anlass</p>
                  <p className="text-sm font-semibold text-[#1e2528]">{reservation.occasion}</p>
                </div>
              </div>
            )}

            {reservation.notes && (
              <div className="pt-2 border-t border-[#f0f2f4]">
                <p className="text-xs text-[#8c9196] uppercase tracking-wider font-medium mb-1">Besondere Wünsche</p>
                <p className="text-sm text-[#4a6572]">{reservation.notes}</p>
              </div>
            )}
          </div>
        </div>

        {/* Guest info */}
        <div className="bg-white rounded-xl p-6 shadow-sm mb-4">
          <h3 className="text-sm font-semibold text-[#1e2528] mb-4">Kontaktdaten</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#8c9196]">Name</span>
              <span className="font-medium text-[#1e2528]">{guest.firstName} {guest.lastName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8c9196]">E-Mail</span>
              <span className="font-medium text-[#1e2528]">{guest.email}</span>
            </div>
            {guest.phone && (
              <div className="flex justify-between">
                <span className="text-[#8c9196]">Telefon</span>
                <span className="font-medium text-[#1e2528]">{guest.phone}</span>
              </div>
            )}
          </div>
        </div>

        {/* Restaurant info */}
        <div className="bg-white rounded-xl p-6 shadow-sm mb-6">
          <h3 className="text-sm font-semibold text-[#1e2528] mb-4">Restaurant</h3>
          <div className="space-y-3">
            {(restaurant.address || restaurant.city) && (
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#8c9196] mt-0.5 flex-shrink-0" />
                <span className="text-sm text-[#4a6572]">
                  {[restaurant.address, restaurant.city].filter(Boolean).join(", ")}
                </span>
              </div>
            )}
            {restaurant.phone && (
              <div className="flex items-center gap-3">
                <Phone className="w-4 h-4 text-[#8c9196] flex-shrink-0" />
                <a href={`tel:${restaurant.phone}`} className="text-sm hover:underline" style={{ color: primaryColor }}>
                  {restaurant.phone}
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Cancel button */}
        {canCancel && !cancelled && (
          <>
            {!showCancelConfirm ? (
              <button
                onClick={() => setShowCancelConfirm(true)}
                className="w-full py-3 rounded-xl text-sm font-semibold text-[#ba1a1a] bg-[#fdecea] hover:bg-[#fad7d3] transition-colors"
              >
                Reservierung stornieren
              </button>
            ) : (
              <div className="bg-white rounded-xl p-6 shadow-sm border border-[#fad7d3]">
                <div className="flex items-start gap-3 mb-4">
                  <AlertTriangle className="w-5 h-5 text-[#ba1a1a] flex-shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-semibold text-[#1e2528] mb-1">Reservierung wirklich stornieren?</h3>
                    <p className="text-sm text-[#4a6572]">
                      Diese Aktion kann nicht rückgängig gemacht werden. Sie erhalten eine Bestätigung per E-Mail.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => setShowCancelConfirm(false)}
                    disabled={cancelling}
                    className="flex-1 py-2.5 rounded-lg text-sm font-medium text-[#4a6572] bg-[#f5f7f8] hover:bg-[#eef1f3] transition-colors"
                  >
                    Abbrechen
                  </button>
                  <button
                    onClick={handleCancel}
                    disabled={cancelling}
                    className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#ba1a1a] hover:bg-[#a01515] transition-colors flex items-center justify-center gap-2"
                  >
                    {cancelling ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Wird storniert…
                      </>
                    ) : (
                      "Ja, stornieren"
                    )}
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* New booking link */}
        <div className="mt-6 text-center">
          <a
            href={`/${slug}`}
            className="text-sm font-medium hover:underline"
            style={{ color: primaryColor }}
          >
            Neue Reservierung erstellen
          </a>
        </div>

        {/* Footer */}
        <p className="text-xs text-[#8c9196] text-center mt-8">
          Bei Fragen kontaktieren Sie bitte direkt das Restaurant.
        </p>
      </div>
    </div>
  );
}
