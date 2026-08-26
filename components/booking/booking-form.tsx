"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { ChevronLeft, ChevronRight, Check, Loader2, Mail, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { bookingReservationSchema, zodFieldErrors } from "@/lib/validations";
import { getBookingStrings, formatBookingDate, type BookingLang } from "@/lib/booking-i18n";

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

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}
function getFirstDayOfMonth(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

interface CustomFieldConfig {
  label: string;
  type: string; // "text" | "select"
  required: boolean;
  options?: string[];
}

interface BookingFormProps {
  slug: string;
  maxPartySize: number;
  phoneVisible?: boolean;
  notesVisible?: boolean;
  occasionVisible?: boolean;
  occasionOptions?: string[] | null;
  customFields?: CustomFieldConfig[] | null;
  footerText?: string | null;
  // Booking-page customization
  stepLabels?: { step1?: string; step2?: string; step3?: string } | null;
  confirmationMsg?: string | null;
  pendingMsg?: string | null;
  language?: string | null;
  termsEnabled?: boolean;
  termsUrl?: string | null;
  newsletterEnabled?: boolean;
  newsletterLabel?: string | null;
  guestCountStyle?: "buttons" | "dropdown" | "stepper" | null;
  timeSlotStyle?: "buttons" | "dropdown" | "list" | null;
}

const DEFAULT_OCCASION_OPTIONS = ["Geburtstag", "Jubiläum", "Geschäftsessen", "Date", "Sonstiges"];

export function BookingForm({
  slug,
  maxPartySize,
  phoneVisible = true,
  notesVisible = true,
  occasionVisible = false,
  occasionOptions,
  customFields,
  footerText,
  stepLabels,
  confirmationMsg,
  pendingMsg,
  language,
  termsEnabled = false,
  termsUrl,
  newsletterEnabled = false,
  newsletterLabel,
  guestCountStyle = "buttons",
  timeSlotStyle = "buttons",
}: BookingFormProps) {
  const lang: BookingLang = language === "en" ? "en" : "de";
  const t = getBookingStrings(lang);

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
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});

  const activeCustomFields = (customFields ?? []).filter((f) => f.label.trim());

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
    const guestFieldKeys = ["firstName", "lastName", "email"];
    const filtered: Record<string, string> = {};
    if (!result.success) {
      const guestErrors = zodFieldErrors(result.error);
      for (const f of guestFieldKeys) {
        if (guestErrors[f]) filtered[f] = guestErrors[f];
      }
    }
    if (termsEnabled && !acceptedTerms) {
      filtered.terms = t.requiredAccept;
    }
    for (const field of activeCustomFields) {
      if (field.required && !(customFieldValues[field.label] ?? "").trim()) {
        filtered[`custom:${field.label}`] = t.requiredField;
      }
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

  function selectTime(time: string) {
    setBooking((b) => ({ ...b, time }));
    track("time_selected", { date: booking.date, time, partySize: booking.partySize });
  }

  function changePartySize(n: number) {
    if (n < 1 || n > maxPartySize) return;
    setBooking((b) => ({ ...b, partySize: n, date: "", time: "" }));
    track("party_size_selected", { partySize: n });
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
      const customFieldAnswers = activeCustomFields
        .map((f) => ({ label: f.label, value: (customFieldValues[f.label] ?? "").trim() }))
        .filter((a) => a.value);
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
        newsletterOptIn: newsletterEnabled ? newsletterOptIn : undefined,
        customFields: customFieldAnswers.length > 0 ? customFieldAnswers : undefined,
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
          newsletterOptIn,
        },
      });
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

  // Derived step labels (admin overrides → defaults from translation table)
  const stepDateTimeLabel = stepLabels?.step1 || t.stepDateTime;
  const stepContactLabel = stepLabels?.step2 || t.stepContact;
  const stepConfirmLabel = stepLabels?.step3 || t.stepConfirm;
  const stepLabelList = [stepDateTimeLabel, stepContactLabel, stepConfirmLabel];

  if (done) {
    const titleKey: "verify" | "pending" | "confirm" = verificationRequired
      ? "verify"
      : reservationStatus === "pending"
        ? "pending"
        : "confirm";
    const title =
      titleKey === "verify"
        ? t.verifyTitle
        : titleKey === "pending"
          ? t.pendingTitle
          : t.confirmTitle;
    // Admin-supplied confirmation/pending messages override the default body
    const customBody =
      titleKey === "pending" && pendingMsg
        ? pendingMsg
        : titleKey === "confirm" && confirmationMsg
          ? confirmationMsg
          : null;

    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
        <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center mb-2">
          {verificationRequired ? <Mail className="w-8 h-8 text-[var(--color-on-primary)]" /> : <Check className="w-8 h-8 text-[var(--color-on-primary)]" />}
        </div>
        <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
          {title}
        </h2>
        <p className="text-[var(--color-on-surface-variant)] text-sm max-w-xs">
          {customBody
            ? customBody
            : titleKey === "verify"
              ? t.verifyBody(booking.email)
              : titleKey === "pending"
                ? t.pendingBodyEmail(booking.email)
                : t.confirmBodyEmail(booking.email)}
        </p>
        <div className="mt-4 bg-[var(--color-surface-container-low)] rounded-lg px-6 py-4 text-sm space-y-2 w-full max-w-xs">
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">{t.summaryDate}</span>
            <span className="font-medium text-[var(--color-on-surface)]">{formatBookingDate(booking.date, lang)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">{t.summaryTime}</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.time}{t.timesUhr ? ` ${t.timesUhr}` : ""}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">{t.summaryPersons}</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.partySize}</span>
          </div>
        </div>
        <Button variant="tertiary" onClick={() => { setDone(false); setStep("datetime"); setBooking(b => ({ ...b, date: "", time: "" })); }}>
          {t.anotherBooking}
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full">
      {/* Step indicator */}
      <div className="flex items-center gap-0 mb-8">
        {(["datetime", "guest", "confirm"] as Step[]).map((s, i) => {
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
                  {stepLabelList[i]}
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
              {t.persons}
            </p>
            <PartySizePicker
              variant={guestCountStyle ?? "buttons"}
              value={booking.partySize}
              max={maxPartySize}
              onChange={changePartySize}
              t={t}
            />
          </div>

          {/* Calendar */}
          {availabilityLoading ? (
            <div className="flex items-center gap-2 py-4">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              <span className="text-sm text-[var(--color-on-surface-variant)]">{t.checkingAvailability}</span>
            </div>
          ) : availableDays.size === 0 ? (
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-6 text-center">
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {t.noAvailability(booking.partySize)}
              </p>
              <p className="text-xs text-[var(--color-outline)] mt-1">
                {t.tryAnotherSize}
              </p>
            </div>
          ) : (
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
              {t.date}
            </p>
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-4">
              <div className="flex items-center justify-between mb-4">
                <button onClick={() => shiftMonth(-1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                  {t.months[calMonth.month]} {calMonth.year}
                </span>
                <button onClick={() => shiftMonth(1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 mb-1">
                {t.daysShort.map((d) => (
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
                  <span className="text-sm text-[var(--color-on-surface-variant)]">{t.checkingAvailability}</span>
                </div>
              ) : slotsError ? (
                <p className="text-sm text-[var(--color-error)] py-2">{slotsError}</p>
              ) : slots.length === 0 || !slots.some((s) => s.available) ? (
                <div className="bg-[var(--color-surface-container-low)] rounded-lg p-6 text-center">
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {t.noTimes}
                  </p>
                  <p className="text-xs text-[var(--color-outline)] mt-1">
                    {t.pickAnother}
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                    {t.time}
                  </p>
                  <TimeSlotPicker
                    variant={timeSlotStyle ?? "buttons"}
                    slots={slots.filter((s) => s.available).map((s) => s.time)}
                    value={booking.time}
                    onChange={selectTime}
                    t={t}
                  />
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
            {t.next}
          </Button>
        </div>
      )}

      {/* Step 2: Guest details + submit */}
      {step === "guest" && (
        <div className="space-y-5">
          {/* Booking summary */}
          <div className="flex items-center justify-between px-4 py-3 bg-[var(--color-surface-container-low)] rounded-lg text-sm">
            <span className="text-[var(--color-on-surface)]">
              {formatBookingDate(booking.date, lang)} · {booking.time}{t.timesUhr ? ` ${t.timesUhr}` : ""} · {booking.partySize} {booking.partySize === 1 ? t.person : t.persons}
            </span>
            <button
              onClick={() => setStep("datetime")}
              className="text-xs text-[var(--color-primary)] hover:underline ml-3 flex-shrink-0"
            >
              {lang === "en" ? "Change" : "Ändern"}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Input
              label={t.firstName}
              value={booking.firstName}
              onChange={(e) => setBooking((b) => ({ ...b, firstName: e.target.value }))}
              onBlur={(e) => validateField("firstName", e.target.value)}
              placeholder={t.namePlaceholderFirst}
              error={errors.firstName}
            />
            <Input
              label={t.lastName}
              value={booking.lastName}
              onChange={(e) => setBooking((b) => ({ ...b, lastName: e.target.value }))}
              onBlur={(e) => validateField("lastName", e.target.value)}
              placeholder={t.namePlaceholderLast}
              error={errors.lastName}
            />
          </div>
          <Input
            label={t.email}
            type="email"
            value={booking.email}
            onChange={(e) => setBooking((b) => ({ ...b, email: e.target.value }))}
            onBlur={(e) => validateField("email", e.target.value)}
            placeholder={t.emailPlaceholder}
            error={errors.email}
          />
          {phoneVisible && (
            <Input
              label={t.phoneOptional}
              type="tel"
              value={booking.phone}
              onChange={(e) => setBooking((b) => ({ ...b, phone: e.target.value }))}
              placeholder="+49 151 …"
            />
          )}

          {occasionVisible && (
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                {t.occasionOptional}
              </label>
              <select
                value={booking.occasion}
                onChange={(e) => setBooking((b) => ({ ...b, occasion: e.target.value }))}
                className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
              >
                <option value="">{t.pleaseSelect}</option>
                {(occasionOptions && occasionOptions.length > 0 ? occasionOptions : DEFAULT_OCCASION_OPTIONS).map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          )}

          {activeCustomFields.map((field) => {
            const errKey = `custom:${field.label}`;
            const val = customFieldValues[field.label] ?? "";
            const setVal = (v: string) => {
              setCustomFieldValues((c) => ({ ...c, [field.label]: v }));
              if (errors[errKey] && v.trim()) {
                setErrors((er) => { const n = { ...er }; delete n[errKey]; return n; });
              }
            };
            const labelText = field.required ? `${field.label} *` : field.label;
            if (field.type === "select") {
              return (
                <div key={field.label} className="flex flex-col gap-1">
                  <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                    {labelText}
                  </label>
                  <select
                    value={val}
                    onChange={(e) => setVal(e.target.value)}
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
                  >
                    <option value="">{t.pleaseSelect}</option>
                    {(field.options ?? []).filter((o) => o.trim()).map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                  {errors[errKey] && (
                    <p className="text-xs text-[var(--color-error)]">{errors[errKey]}</p>
                  )}
                </div>
              );
            }
            return (
              <Input
                key={field.label}
                label={labelText}
                value={val}
                onChange={(e) => setVal(e.target.value)}
                error={errors[errKey]}
              />
            );
          })}

          {notesVisible && (
            !showNotes ? (
              <button
                onClick={() => setShowNotes(true)}
                className="text-xs text-[var(--color-primary)] hover:underline text-left"
              >
                {t.notesAdd}
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
                  {t.notesLabel}
                </label>
                <textarea
                  value={booking.notes}
                  onChange={(e) => setBooking((b) => ({ ...b, notes: e.target.value }))}
                  placeholder={t.notesPlaceholder}
                  rows={3}
                  className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
                />
              </div>
            )
          )}

          {(termsEnabled || newsletterEnabled) && (
            <div className="flex flex-col gap-2 pt-1">
              {termsEnabled && (
                <label className="flex items-start gap-2 text-sm text-[var(--color-on-surface)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => {
                      setAcceptedTerms(e.target.checked);
                      if (e.target.checked) {
                        setErrors((er) => { const n = { ...er }; delete n.terms; return n; });
                      }
                    }}
                    className="mt-0.5 accent-[var(--color-primary)]"
                  />
                  <span>
                    {t.acceptTermsPrefix}
                    {termsUrl ? (
                      <a
                        href={termsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--color-primary)] underline"
                      >
                        {t.acceptTermsLink}
                      </a>
                    ) : (
                      <span>{t.acceptTermsLink}</span>
                    )}
                  </span>
                </label>
              )}
              {errors.terms && (
                <p className="text-xs text-[var(--color-error)]">{errors.terms}</p>
              )}
              {newsletterEnabled && (
                <label className="flex items-start gap-2 text-sm text-[var(--color-on-surface)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newsletterOptIn}
                    onChange={(e) => setNewsletterOptIn(e.target.checked)}
                    className="mt-0.5 accent-[var(--color-primary)]"
                  />
                  <span>{newsletterLabel?.trim() ? newsletterLabel : t.newsletterDefault}</span>
                </label>
              )}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => setStep("datetime")} className="flex-1">
              {t.back}
            </Button>
            <Button
              disabled={!booking.firstName || !booking.lastName || !booking.email}
              onClick={() => { if (validateGuestStep()) setStep("confirm"); }}
              className="flex-1"
              size="lg"
            >
              {t.next}
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Confirm */}
      {step === "confirm" && (
        <div className="space-y-6">
          <div className="bg-[var(--color-surface-container-low)] rounded-lg p-5 space-y-3">
            {[
              { label: t.summaryDate, value: formatBookingDate(booking.date, lang) },
              { label: t.summaryTime, value: t.timesUhr ? `${booking.time} ${t.timesUhr}` : booking.time },
              { label: t.summaryPersons, value: `${booking.partySize} ${booking.partySize === 1 ? t.person : t.persons}` },
              { label: t.summaryName, value: `${booking.firstName} ${booking.lastName}` },
              { label: t.summaryEmail, value: booking.email },
              ...(booking.phone ? [{ label: t.summaryPhone, value: booking.phone }] : []),
              ...(booking.occasion ? [{ label: t.summaryOccasion, value: booking.occasion }] : []),
              ...activeCustomFields
                .filter((f) => (customFieldValues[f.label] ?? "").trim())
                .map((f) => ({ label: f.label, value: (customFieldValues[f.label] ?? "").trim() })),
              ...(booking.notes ? [{ label: t.summaryNotes, value: booking.notes }] : []),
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
              {t.back}
            </Button>
            <Button onClick={handleReserve} disabled={submitting} className="flex-1" size="lg">
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t.sending}
                </span>
              ) : (
                t.reserveNow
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

/* ── Party size variants (admin "guestCountStyle") ───────────────────────── */

function PartySizePicker({
  variant,
  value,
  max,
  onChange,
  t,
}: {
  variant: "buttons" | "dropdown" | "stepper";
  value: number;
  max: number;
  onChange: (n: number) => void;
  t: ReturnType<typeof getBookingStrings>;
}) {
  if (variant === "dropdown") {
    return (
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent appearance-none cursor-pointer"
      >
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {n} {n === 1 ? t.person : t.persons}
          </option>
        ))}
      </select>
    );
  }

  if (variant === "stepper") {
    return (
      <div className="inline-flex items-center gap-3 bg-[var(--color-surface-container)] rounded-md px-3 py-1.5">
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          disabled={value <= 1}
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-primary)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <span className="min-w-8 text-center text-sm font-semibold text-[var(--color-on-surface)]">
          {value}
        </span>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-primary)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // default: buttons
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          onClick={() => onChange(n)}
          className={cn(
            "w-10 h-10 rounded-md text-sm font-medium transition-colors",
            value === n
              ? "gradient-primary text-[var(--color-on-primary)]"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
          )}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

/* ── Time-slot variants (admin "timeSlotStyle") ──────────────────────────── */

function TimeSlotPicker({
  variant,
  slots,
  value,
  onChange,
  t,
}: {
  variant: "buttons" | "dropdown" | "list";
  slots: string[];
  value: string;
  onChange: (time: string) => void;
  t: ReturnType<typeof getBookingStrings>;
}) {
  const suffix = t.timesUhr ? ` ${t.timesUhr}` : "";

  if (variant === "dropdown") {
    return (
      <select
        value={value}
        onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent appearance-none cursor-pointer"
      >
        <option value="">{t.pleaseSelect}</option>
        {slots.map((time) => (
          <option key={time} value={time}>
            {time}{suffix}
          </option>
        ))}
      </select>
    );
  }

  if (variant === "list") {
    return (
      <div className="flex flex-col gap-2">
        {slots.map((time) => (
          <button
            key={time}
            onClick={() => onChange(time)}
            className={cn(
              "w-full px-4 h-11 rounded-md text-sm font-medium transition-colors flex items-center",
              value === time
                ? "gradient-primary text-[var(--color-on-primary)]"
                : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
            )}
          >
            {time}{suffix}
          </button>
        ))}
      </div>
    );
  }

  // default: buttons
  return (
    <div className="flex flex-wrap gap-2">
      {slots.map((time) => (
        <button
          key={time}
          onClick={() => onChange(time)}
          className={cn(
            "px-3 h-9 rounded-md text-sm font-medium transition-colors",
            value === time
              ? "gradient-primary text-[var(--color-on-primary)]"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
          )}
        >
          {time}
        </button>
      ))}
    </div>
  );
}
