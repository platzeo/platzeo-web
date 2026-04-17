"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { ChevronLeft, ChevronRight, Check, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { bookingReservationSchema, zodFieldErrors } from "@/lib/validations";

type TrackEvent =
  | "view"
  | "party_size_selected"
  | "date_selected"
  | "time_selected"
  | "step_changed"
  | "submit_started"
  | "submit_succeeded"
  | "submit_failed";

interface TrackPayload {
  sessionId: string;
  event: TrackEvent;
  date?: string;
  time?: string;
  partySize?: number;
  step?: string;
  meta?: Record<string, unknown>;
  referrer?: string;
}

function getOrCreateSessionId(): string {
  if (typeof window === "undefined") return "";
  const KEY = "platzeo:bk_sid";
  try {
    const existing = window.sessionStorage.getItem(KEY);
    if (existing) return existing;
    const next = (
      crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
    ).replace(/-/g, "");
    window.sessionStorage.setItem(KEY, next);
    return next;
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function sendTrack(slug: string, payload: TrackPayload) {
  if (typeof window === "undefined") return;
  const url = `/api/booking/${slug}/track`;
  const body = JSON.stringify(payload);
  // Use sendBeacon when available so the request survives page unload.
  if (navigator.sendBeacon) {
    try {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(url, blob)) return;
    } catch {
      /* fall through to fetch */
    }
  }
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

type Step = "datetime" | "guest" | "confirm";

interface BookingState {
  date: string;
  time: string;
  partySize: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes: string;
  occasion: string;
}

interface Slot {
  time: string;
  available: boolean;
  requestMode: boolean;
}

function formatDateDE(dateStr: string): string {
  const months = [
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember",
  ];
  const [year, month, day] = dateStr.split("-").map(Number);
  return `${day}. ${months[month - 1]} ${year}`;
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}
function getFirstDayOfMonth(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

const MONTH_NAMES = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];
const DAY_NAMES_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

interface BookingFormProps {
  slug: string;
  maxPartySize: number;
  phoneVisible?: boolean;
  notesVisible?: boolean;
  occasionVisible?: boolean;
  occasionOptions?: string[];
  footerText?: string;
}

const DEFAULT_OCCASION_OPTIONS = ["Geburtstag", "Jubiläum", "Geschäftsessen", "Date", "Sonstiges"];

export function BookingForm({ slug, maxPartySize, phoneVisible = true, notesVisible = true, occasionVisible = false, occasionOptions, footerText }: BookingFormProps) {
  const [step, setStep] = useState<Step>("datetime");
  const [booking, setBooking] = useState<BookingState>({
    date: "", time: "", partySize: 2,
    firstName: "", lastName: "", email: "", phone: "", notes: "", occasion: "",
  });
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [done, setDone] = useState(false);
  const [reservationStatus, setReservationStatus] = useState<string>("confirmed");
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showNotes, setShowNotes] = useState(false);
  const [availableDays, setAvailableDays] = useState<Set<string>>(new Set());
  const [availabilityLoading, setAvailabilityLoading] = useState(false);

  const sessionIdRef = useRef<string>("");
  if (!sessionIdRef.current) sessionIdRef.current = getOrCreateSessionId();

  const track = useCallback(
    (event: TrackEvent, extra?: Omit<TrackPayload, "sessionId" | "event">) => {
      if (!sessionIdRef.current) return;
      sendTrack(slug, {
        sessionId: sessionIdRef.current,
        event,
        ...extra,
      });
    },
    [slug],
  );

  function validateField(field: string, value: string) {
    const guestFields = { firstName: booking.firstName, lastName: booking.lastName, email: booking.email };
    const testData = { ...guestFields, [field]: value, date: booking.date || "2000-01-01", time: booking.time || "12:00", partySize: booking.partySize };
    const result = bookingReservationSchema.safeParse(testData);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const fieldError = result.error.issues.find((i) => i.path[0] === field);
      if (fieldError) {
        setErrors((e) => ({ ...e, [field]: fieldError.message }));
      } else {
        setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  function validateGuestStep(): boolean {
    const result = bookingReservationSchema.safeParse({
      ...booking,
      date: booking.date || "2000-01-01",
      time: booking.time || "12:00",
    });
    if (result.success) {
      setErrors({});
      return true;
    }
    const guestFields = ["firstName", "lastName", "email"];
    const guestErrors = zodFieldErrors(result.error);
    const filtered: Record<string, string> = {};
    for (const f of guestFields) {
      if (guestErrors[f]) filtered[f] = guestErrors[f];
    }
    setErrors(filtered);
    return Object.keys(filtered).length === 0;
  }

  // Fire a single `view` event when the form first mounts.
  useEffect(() => {
    track("view", {
      referrer:
        typeof document !== "undefined" ? document.referrer || undefined : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Notify embed parent when step changes + record funnel transition.
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step } }));
    }
    track("step_changed", { step });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Fetch monthly availability
  useEffect(() => {
    let cancelled = false;
    async function fetchAvailability() {
      setAvailabilityLoading(true);
      try {
        const data = await api.booking.getAvailability(
          slug,
          calMonth.year,
          calMonth.month + 1,
          booking.partySize
        );
        if (!cancelled) {
          setAvailableDays(new Set(data.availableDays));
        }
      } catch {
        if (!cancelled) setAvailableDays(new Set());
      } finally {
        if (!cancelled) setAvailabilityLoading(false);
      }
    }
    fetchAvailability();
    return () => { cancelled = true; };
  }, [slug, calMonth.year, calMonth.month, booking.partySize]);

  useEffect(() => {
    if (!booking.date) {
      setSlots([]);
      return;
    }
    let cancelled = false;
    async function fetchSlots() {
      setSlotsLoading(true);
      setSlotsError(null);
      setSlots([]);
      try {
        const data = await api.booking.getSlots(slug, booking.date, booking.partySize);
        if (!cancelled) {
          setSlots(data.slots || []);
        }
      } catch (err: any) {
        if (!cancelled) setSlotsError(err.message || "Fehler beim Laden der Zeiten");
      } finally {
        if (!cancelled) setSlotsLoading(false);
      }
    }
    fetchSlots();
    return () => { cancelled = true; };
  }, [slug, booking.date, booking.partySize]);

  function selectDate(dateStr: string) {
    setBooking((b) => ({ ...b, date: dateStr, time: "" }));
    track("date_selected", { date: dateStr, partySize: booking.partySize });
  }

  const daysInMonth = getDaysInMonth(calMonth.year, calMonth.month);
  const firstDay = getFirstDayOfMonth(calMonth.year, calMonth.month);

  function shiftMonth(delta: number) {
    setCalMonth((c) => {
      let m = c.month + delta;
      let y = c.year;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      return { year: y, month: m };
    });
  }

  async function handleReserve() {
    if (!validateGuestStep()) return;
    setSubmitting(true);
    setSubmitError(null);
    track("submit_started", {
      date: booking.date,
      time: booking.time,
      partySize: booking.partySize,
    });
    try {
      const result = await api.booking.reserve(slug, {
        date: booking.date,
        time: booking.time,
        partySize: booking.partySize,
        firstName: booking.firstName,
        lastName: booking.lastName,
        email: booking.email,
        phone: booking.phone || undefined,
        notes: booking.notes || undefined,
        occasion: booking.occasion || undefined,
      });
      setReservationStatus(result.status || "confirmed");
      setVerificationRequired(!!result.verificationRequired);
      setDone(true);
      track("submit_succeeded", {
        date: booking.date,
        time: booking.time,
        partySize: booking.partySize,
        meta: {
          status: result.status || "confirmed",
          verificationRequired: !!result.verificationRequired,
        },
      });
      // Notify embed parent (if embedded)
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("platzeo:booking-confirmed"));
        window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step: "done" } }));
      }
    } catch (err: any) {
      setSubmitError(err.message || "Reservierung fehlgeschlagen");
      track("submit_failed", {
        date: booking.date,
        time: booking.time,
        partySize: booking.partySize,
        meta: { error: err?.message ?? "unknown" },
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
        <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center mb-2">
          {verificationRequired ? <Mail className="w-8 h-8 text-[var(--color-on-primary)]" /> : <Check className="w-8 h-8 text-[var(--color-on-primary)]" />}
        </div>
        <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
          {verificationRequired
            ? "E-Mail bestätigen"
            : reservationStatus === "pending"
              ? "Anfrage gesendet!"
              : "Reservierung bestätigt!"}
        </h2>
        <p className="text-[var(--color-on-surface-variant)] text-sm max-w-xs">
          {verificationRequired
            ? <>Wir haben Ihnen eine E-Mail an <strong>{booking.email}</strong> gesendet. Bitte bestätigen Sie Ihre Reservierung innerhalb von 30 Minuten.</>
            : reservationStatus === "pending"
              ? <>Ihre Anfrage wurde gesendet. Sie erhalten eine Bestätigung an <strong>{booking.email}</strong>.</>
              : <>Bestätigung gesendet an <strong>{booking.email}</strong>. Wir freuen uns auf Sie!</>}
        </p>
        <div className="mt-4 bg-[var(--color-surface-container-low)] rounded-lg px-6 py-4 text-sm space-y-2 w-full max-w-xs">
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Datum</span>
            <span className="font-medium text-[var(--color-on-surface)]">{formatDateDE(booking.date)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Zeit</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.time} Uhr</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Personen</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.partySize}</span>
          </div>
        </div>
        <Button variant="tertiary" onClick={() => { setDone(false); setStep("datetime"); setBooking(b => ({ ...b, date: "", time: "" })); }}>
          Weitere Reservierung
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full">
      {/* Step indicator */}
      <div className="flex items-center gap-0 mb-8">
        {(["datetime", "guest", "confirm"] as Step[]).map((s, i) => {
          const labels = ["Datum & Zeit", "Kontakt", "Bestätigung"];
          const isActive = step === s;
          const isPast =
            (s === "datetime") ||
            (s === "guest" && (step === "guest" || step === "confirm")) ||
            (s === "confirm" && step === "confirm");
          return (
            <div key={s} className="flex items-center flex-1">
              <div className="flex flex-col items-center gap-1">
                <div className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors",
                  isActive
                    ? "gradient-primary text-[var(--color-on-primary)]"
                    : isPast && !isActive
                    ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]"
                )}>
                  {i + 1}
                </div>
                <span className={cn("text-xs whitespace-nowrap", isActive ? "text-[var(--color-primary)] font-medium" : "text-[var(--color-on-surface-variant)]")}>
                  {labels[i]}
                </span>
              </div>
              {i < 2 && (
                <div className="flex-1 h-px bg-[var(--color-surface-container-high)] mx-2 mt-[-14px]" />
              )}
            </div>
          );
        })}
      </div>

      {/* Step 1: Date & Time */}
      {step === "datetime" && (
        <div className="space-y-6">
          {/* Party size */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
              Personen
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              {Array.from({ length: maxPartySize }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  onClick={() => {
                    setBooking((b) => ({ ...b, partySize: n, date: "", time: "" }));
                    track("party_size_selected", { partySize: n });
                  }}
                  className={cn(
                    "w-10 h-10 rounded-md text-sm font-medium transition-colors",
                    booking.partySize === n
                      ? "gradient-primary text-[var(--color-on-primary)]"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Calendar */}
          {availabilityLoading ? (
            <div className="flex items-center gap-2 py-4">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              <span className="text-sm text-[var(--color-on-surface-variant)]">Verfügbarkeit wird geprüft…</span>
            </div>
          ) : availableDays.size === 0 ? (
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-6 text-center">
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Leider sind keine Termine für {booking.partySize} {booking.partySize === 1 ? "Person" : "Personen"} verfügbar.
              </p>
              <p className="text-xs text-[var(--color-outline)] mt-1">
                Bitte versuchen Sie eine andere Personenanzahl.
              </p>
            </div>
          ) : (
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
              Datum
            </p>
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-4">
              <div className="flex items-center justify-between mb-4">
                <button onClick={() => shiftMonth(-1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                  {MONTH_NAMES[calMonth.month]} {calMonth.year}
                </span>
                <button onClick={() => shiftMonth(1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 mb-1">
                {DAY_NAMES_SHORT.map((d) => (
                  <div key={d} className="text-center text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--color-outline)] py-1">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: firstDay }).map((_, i) => (
                  <div key={`empty-${i}`} />
                ))}
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const d = i + 1;
                  const dateStr = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                  const dateObj = new Date(calMonth.year, calMonth.month, d);
                  const isPast = dateObj < today;
                  const isSelected = booking.date === dateStr;
                  const hasAvailability = availableDays.has(dateStr);
                  const isUnavailable = !isPast && !availabilityLoading && !hasAvailability;
                  return (
                    <button
                      key={d}
                      disabled={isPast || isUnavailable}
                      onClick={() => selectDate(dateStr)}
                      className={cn(
                        "aspect-square flex items-center justify-center text-sm rounded-md transition-colors",
                        isSelected && "gradient-primary text-[var(--color-on-primary)] font-semibold",
                        !isSelected && !isPast && hasAvailability && "bg-[var(--color-primary)]/10 text-[var(--color-primary)] font-medium hover:bg-[var(--color-primary)]/20",
                        isUnavailable && "text-[var(--color-outline)] opacity-40 cursor-not-allowed",
                        isPast && "text-[var(--color-outline)] opacity-40 cursor-not-allowed"
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          )}

          {/* Time slots */}
          {booking.date && (
            <div>
              {slotsLoading ? (
                <div className="flex items-center gap-2 py-4">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
                  <span className="text-sm text-[var(--color-on-surface-variant)]">Verfügbarkeit wird geprüft…</span>
                </div>
              ) : slotsError ? (
                <p className="text-sm text-[var(--color-error)] py-2">{slotsError}</p>
              ) : slots.length === 0 || !slots.some((s) => s.available) ? (
                <div className="bg-[var(--color-surface-container-low)] rounded-lg p-6 text-center">
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    Keine verfügbaren Zeiten für dieses Datum.
                  </p>
                  <p className="text-xs text-[var(--color-outline)] mt-1">
                    Bitte wählen Sie ein anderes Datum.
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                    Uhrzeit
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {slots.filter((s) => s.available).map((slot) => (
                      <button
                        key={slot.time}
                        onClick={() => {
                          setBooking((b) => ({ ...b, time: slot.time }));
                          track("time_selected", {
                            date: booking.date,
                            time: slot.time,
                            partySize: booking.partySize,
                          });
                        }}
                        className={cn(
                          "px-3 h-9 rounded-md text-sm font-medium transition-colors",
                          booking.time === slot.time
                            ? "gradient-primary text-[var(--color-on-primary)]"
                            : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
                        )}
                      >
                        {slot.time}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          <Button
            disabled={!booking.date || !booking.time}
            onClick={() => setStep("guest")}
            className="w-full"
            size="lg"
          >
            Weiter
          </Button>
        </div>
      )}

      {/* Step 2: Guest details + submit */}
      {step === "guest" && (
        <div className="space-y-5">
          {/* Booking summary */}
          <div className="flex items-center justify-between px-4 py-3 bg-[var(--color-surface-container-low)] rounded-lg text-sm">
            <span className="text-[var(--color-on-surface)]">
              {formatDateDE(booking.date)} · {booking.time} Uhr · {booking.partySize} {booking.partySize === 1 ? "Person" : "Personen"}
            </span>
            <button
              onClick={() => setStep("datetime")}
              className="text-xs text-[var(--color-primary)] hover:underline ml-3 flex-shrink-0"
            >
              Ändern
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname"
              value={booking.firstName}
              onChange={(e) => setBooking((b) => ({ ...b, firstName: e.target.value }))}
              onBlur={(e) => validateField("firstName", e.target.value)}
              placeholder="Maria"
              error={errors.firstName}
            />
            <Input
              label="Nachname"
              value={booking.lastName}
              onChange={(e) => setBooking((b) => ({ ...b, lastName: e.target.value }))}
              onBlur={(e) => validateField("lastName", e.target.value)}
              placeholder="Müller"
              error={errors.lastName}
            />
          </div>
          <Input
            label="E-Mail"
            type="email"
            value={booking.email}
            onChange={(e) => setBooking((b) => ({ ...b, email: e.target.value }))}
            onBlur={(e) => validateField("email", e.target.value)}
            placeholder="maria@beispiel.de"
            error={errors.email}
          />
          {phoneVisible && (
            <Input
              label="Telefon (optional)"
              type="tel"
              value={booking.phone}
              onChange={(e) => setBooking((b) => ({ ...b, phone: e.target.value }))}
              placeholder="+49 151 …"
            />
          )}

          {occasionVisible && (
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                Anlass (optional)
              </label>
              <select
                value={booking.occasion}
                onChange={(e) => setBooking((b) => ({ ...b, occasion: e.target.value }))}
                className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
              >
                <option value="">Bitte wählen</option>
                {(occasionOptions && occasionOptions.length > 0 ? occasionOptions : DEFAULT_OCCASION_OPTIONS).map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          )}

          {notesVisible && (
            !showNotes ? (
              <button
                onClick={() => setShowNotes(true)}
                className="text-xs text-[var(--color-primary)] hover:underline text-left"
              >
                + Besondere Wünsche hinzufügen
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                  Besondere Wünsche
                </label>
                <textarea
                  value={booking.notes}
                  onChange={(e) => setBooking((b) => ({ ...b, notes: e.target.value }))}
                  placeholder="Allergien, besondere Wünsche…"
                  rows={3}
                  className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
                />
              </div>
            )
          )}

          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => setStep("datetime")} className="flex-1">
              Zurück
            </Button>
            <Button
              disabled={!booking.firstName || !booking.lastName || !booking.email}
              onClick={() => { if (validateGuestStep()) setStep("confirm"); }}
              className="flex-1"
              size="lg"
            >
              Weiter
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Confirm */}
      {step === "confirm" && (
        <div className="space-y-6">
          <div className="bg-[var(--color-surface-container-low)] rounded-lg p-5 space-y-3">
            {[
              { label: "Datum", value: formatDateDE(booking.date) },
              { label: "Zeit", value: `${booking.time} Uhr` },
              { label: "Personen", value: `${booking.partySize} Person${booking.partySize > 1 ? "en" : ""}` },
              { label: "Name", value: `${booking.firstName} ${booking.lastName}` },
              { label: "E-Mail", value: booking.email },
              ...(booking.phone ? [{ label: "Telefon", value: booking.phone }] : []),
              ...(booking.occasion ? [{ label: "Anlass", value: booking.occasion }] : []),
              ...(booking.notes ? [{ label: "Wünsche", value: booking.notes }] : []),
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-4 text-sm">
                <span className="text-[var(--color-on-surface-variant)] flex-shrink-0">{label}</span>
                <span className="text-[var(--color-on-surface)] font-medium text-right">{value}</span>
              </div>
            ))}
          </div>

          {submitError && (
            <p className="text-sm text-[var(--color-error)]">{submitError}</p>
          )}

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setStep("guest")} className="flex-1">
              Zurück
            </Button>
            <Button onClick={handleReserve} disabled={submitting} className="flex-1" size="lg">
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Wird gesendet…
                </span>
              ) : (
                "Jetzt reservieren"
              )}
            </Button>
          </div>
        </div>
      )}

      {footerText && (
        <p className="text-xs text-[var(--color-on-surface-variant)] text-center mt-6">
          {footerText}
        </p>
      )}
    </div>
  );
}
