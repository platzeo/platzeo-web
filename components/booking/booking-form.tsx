"use client";

import { useState, useEffect, useId, useRef, useCallback } from "react";
import { ChevronLeft, ChevronRight, Check, Loader2, Mail, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, ApiError } from "@/lib/api";
import { bookingReservationSchema } from "@/lib/validations";
import {
  getBookingStrings,
  formatBookingDate,
  translateBookingError,
  translateBookingFieldErrors,
  type BookingLang,
} from "@/lib/booking-i18n";
import { addDaysStr, todayStr, zonedParts } from "@/lib/dates";
import { selectionDayInWindow } from "@/lib/booking-selection";
import {
  BOOKING_FIELD_LIMITS,
  answerableCustomFields,
  usableOptions,
  type CustomFieldConfig,
  type IdentifiedCustomField,
} from "@/lib/booking-fields";
import { holidayName } from "@/lib/holidays";
import { historyDepth, useHistoryDepth } from "@/components/booking/history-depth";
import { PrivacyNote } from "@/components/booking/privacy-note";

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

/**
 * Online booking was closed while this page was open (the server answers
 * BOOKING_DISABLED or `bookingOpen: false`). Reload once, so the server
 * renders the "not bookable online" panel with the phone number instead of
 * leaving the guest in front of an empty calendar. The flag stops a loop.
 */
function reloadIntoClosedPanel(): boolean {
  if (typeof window === "undefined") return false;
  const KEY = "platzeo:bk_closed_reload";
  try {
    if (window.sessionStorage.getItem(KEY)) return false;
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

function isBookingClosed(err: unknown): boolean {
  return err instanceof ApiError && err.code === "BOOKING_DISABLED";
}

type Step = "datetime" | "guest" | "confirm";

/** Order of the steps; the index is the depth in the browser history. */
const STEPS: readonly Step[] = ["datetime", "guest", "confirm"];
const STEP_HISTORY_KEY = "platzeoBookingStep";

export type BookingPreviewStep = Step | "done";
export type BookingPreviewDoneVariant = "confirmed" | "pending" | "verify";

/* ── Admin-preview mocks (no network) ───────────────────────────────────── */

const PREVIEW_SLOTS = ["18:00", "18:30", "19:00", "19:30", "20:00", "20:30"];
const PREVIEW_TIME = "19:00";
const PREVIEW_SAMPLE_OFFSET_DAYS = 2; // today + 2 → an "available" mock day

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Every other day from today (today, +2, +4, …) counts as available. */
function previewAvailableDays(year: number, month: number): Set<string> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const out = new Set<string>();
  const days = getDaysInMonth(year, month);
  for (let d = 1; d <= days; d++) {
    const date = new Date(year, month, d);
    const diff = Math.round((date.getTime() - today.getTime()) / 86_400_000);
    if (diff >= 0 && diff % 2 === 0) out.add(isoDate(date));
  }
  return out;
}

function previewSampleDate(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + PREVIEW_SAMPLE_OFFSET_DAYS);
  return isoDate(d);
}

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

/* ── What the guest has entered, kept across a reload ───────────────────── */

// Reloading the page (or coming back to it with Forward) used to empty the
// form. The entries are kept in the tab's session storage: they never leave
// the browser, end with the tab and are removed once the booking is sent.
// The consent boxes are not kept; consent is given anew.
const SAVED_FORM_MAX_AGE_MS = 2 * 60 * 60 * 1000;

interface SavedForm {
  savedAt: number;
  booking: BookingState;
  customFieldValues: Record<string, string>;
}

function savedFormKey(slug: string): string {
  return `platzeo:bk_form:${slug}`;
}

function readSavedForm(slug: string): SavedForm | null {
  try {
    const raw = window.sessionStorage.getItem(savedFormKey(slug));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedForm> | null;
    const b = data?.booking as Partial<BookingState> | undefined;
    if (!data || !b || typeof data.savedAt !== "number") return null;
    if (Date.now() - data.savedAt > SAVED_FORM_MAX_AGE_MS) return null;
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const custom: Record<string, string> = {};
    if (data.customFieldValues && typeof data.customFieldValues === "object") {
      for (const [k, v] of Object.entries(data.customFieldValues)) {
        if (typeof v === "string") custom[k] = v.slice(0, BOOKING_FIELD_LIMITS.customFieldValue);
      }
    }
    return {
      savedAt: data.savedAt,
      booking: {
        date: /^\d{4}-\d{2}-\d{2}$/.test(text(b.date, 10)) ? text(b.date, 10) : "",
        time: /^\d{2}:\d{2}$/.test(text(b.time, 5)) ? text(b.time, 5) : "",
        partySize: typeof b.partySize === "number" && Number.isInteger(b.partySize) && b.partySize > 0 ? b.partySize : 2,
        firstName: text(b.firstName, 100),
        lastName: text(b.lastName, 100),
        email: text(b.email, 254),
        phone: text(b.phone, 50),
        notes: text(b.notes, 1000),
        occasion: text(b.occasion, 100),
      },
      customFieldValues: custom,
    };
  } catch {
    return null;
  }
}

function writeSavedForm(slug: string, form: Omit<SavedForm, "savedAt"> | null) {
  try {
    if (form) window.sessionStorage.setItem(savedFormKey(slug), JSON.stringify({ ...form, savedAt: Date.now() }));
    else window.sessionStorage.removeItem(savedFormKey(slug));
  } catch {
    // No storage (private mode, blocked in a frame): the form works without.
  }
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}
/** Column of the 1st in a week that starts on Monday (0 = Monday … 6 = Sunday). */
function getFirstDayOfMonth(year: number, month: number) {
  return (new Date(year, month, 1).getDay() + 6) % 7;
}

/**
 * A slot the form opens with (the embed's `date`, `time` and `partySize`).
 * It is kept when it is free: the day when the restaurant has a table for the
 * party that day, the time when it is offered. Otherwise the form opens on
 * that day's month with nothing chosen, as the availability and slot fetches
 * below take back whatever is not free.
 */
export interface BookingSelection {
  date: string;
  time: string | null;
  partySize: number | null;
}

export interface BookingFormProps {
  slug: string;
  /** The smallest party that can book online. */
  minPartySize?: number;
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
  /** For the privacy sentence under the contact fields: who gets the details. */
  restaurantName?: string | null;
  /** The restaurant's privacy policy; without one the sentence names Platzeo's. */
  privacyUrl?: string | null;
  newsletterEnabled?: boolean;
  newsletterLabel?: string | null;
  guestCountStyle?: "buttons" | "dropdown" | "stepper" | null;
  timeSlotStyle?: "buttons" | "dropdown" | "list" | null;
  /** How far ahead a guest may book; the calendar stops paging there. */
  maxAdvanceDays?: number | null;
  /** Open with this slot chosen (see BookingSelection). Not in preview mode. */
  initialSelection?: BookingSelection | null;
  /** Admin preview: no network, no tracking, no submit. Availability and
   *  slots are mocked and the step is driven by `previewStep`. */
  previewMode?: boolean;
  previewStep?: BookingPreviewStep;
  previewDoneVariant?: BookingPreviewDoneVariant;
}

const DEFAULT_OCCASION_OPTIONS = ["Geburtstag", "Jubiläum", "Geschäftsessen", "Date", "Sonstiges"];

// Options come through usableOptions (lib/booking-fields.ts): trimmed,
// without blanks and repeats, and without anything the reserve route would
// refuse, so a stored over-long option cannot fail a booking.
function resolveOccasionOptions(list: readonly string[] | null | undefined): string[] {
  const normalized = usableOptions(list);
  return normalized.length > 0 ? normalized : DEFAULT_OCCASION_OPTIONS;
}

/** Guest-facing message for a failed booking API call: known error codes
 *  are re-translated into the page language; network failures and other
 *  non-API errors use the given fallback. */
function apiErrorMessage(err: unknown, lang: BookingLang, fallback: string): string {
  return err instanceof ApiError ? translateBookingError(err, lang) : fallback;
}

// Label of a custom field. The text is the restaurant's: it may be long and
// may be one long word, so it wraps anywhere instead of widening the page.
const CUSTOM_LABEL_CLASS =
  "text-sm font-medium text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]";

/** Guest-step input keys the server's VALIDATION_FAILED `errors` can map onto. */
const GUEST_FIELD_KEYS = ["firstName", "lastName", "email", "phone", "notes", "occasion"] as const;

export function BookingForm({
  slug,
  minPartySize = 1,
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
  restaurantName,
  privacyUrl,
  newsletterEnabled = false,
  newsletterLabel,
  guestCountStyle = "buttons",
  timeSlotStyle = "buttons",
  maxAdvanceDays,
  initialSelection = null,
  previewMode = false,
  previewStep,
  previewDoneVariant = "confirmed",
}: BookingFormProps) {
  const lang: BookingLang = language === "en" ? "en" : "de";
  const t = getBookingStrings(lang);

  // Fields carry a stable id (legacy ones get one from their position), so
  // two fields with the same label stay two fields from here to the mail.
  const activeCustomFields = answerableCustomFields(customFields);
  // Prefix for DOM ids: unique per form, so the admin preview and a second
  // form on the same page do not share ids.
  const uid = useId();

  // Sample data for the admin preview: date/time are always preselected so
  // the slot picker is visible; guest fields are filled from step 2 on.
  const previewSeed = previewMode ? previewSeedFor({
    step: previewStep ?? "datetime",
    doneVariant: previewDoneVariant,
    t,
    occasionVisible,
    occasionOptions,
    customFields: activeCustomFields,
    partySize: Math.min(Math.max(minPartySize, 2), Math.max(1, maxPartySize)),
  }) : null;
  const previewSeedKey = previewSeed ? JSON.stringify(previewSeed) : "";

  // The slot from the address. A party size the restaurant does not take
  // online becomes the nearest one it takes, without a time: a time chosen
  // for another party would look like a booking the guest did not ask for.
  // A day before today or past the booking window is dropped here, before
  // the first request: the form never asks for slots of it (S3CF-02).
  const [selectionDayOk] = useState(
    () => !!initialSelection && selectionDayInWindow(initialSelection.date, maxAdvanceDays),
  );
  const selection = !previewMode && initialSelection ? initialSelection : null;
  const nearestPartySize = (n: number) => Math.min(Math.max(minPartySize, n), Math.max(1, maxPartySize));
  const selectionPartySize = nearestPartySize(selection?.partySize || 2);
  const selectionPartyOk = !selection?.partySize || selection.partySize === selectionPartySize;

  const [step, setStep] = useState<Step>(() => previewSeed?.step ?? "datetime");
  const [booking, setBooking] = useState<BookingState>(() => previewSeed?.booking ?? {
    date: selection && selectionDayOk ? selection.date : "",
    time: selection && selectionDayOk && selectionPartyOk ? selection.time ?? "" : "",
    partySize: selectionPartySize,
    firstName: "", lastName: "", email: "", phone: "", notes: "", occasion: "",
  });
  const [calMonth, setCalMonth] = useState(() => {
    // The month of the slot from the address, else the month the restaurant is in.
    if (selection && selectionDayOk) return { year: Number(selection.date.slice(0, 4)), month: Number(selection.date.slice(5, 7)) - 1 };
    const now = zonedParts();
    return { year: now.year, month: now.month - 1 };
  });
  const [done, setDone] = useState(() => previewSeed?.done ?? false);
  const [reservationStatus, setReservationStatus] = useState<string>(() => previewSeed?.reservationStatus ?? "confirmed");
  const [verificationRequired, setVerificationRequired] = useState(() => previewSeed?.verificationRequired ?? false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showNotes, setShowNotes] = useState(() => previewSeed?.showNotes ?? false);
  // The party size the calendar and the times were asked for. It follows the
  // chosen size after a short pause, so tapping "+" four times asks once.
  const [fetchPartySize, setFetchPartySize] = useState(() => previewSeed?.booking.partySize ?? selectionPartySize);
  const [availableDays, setAvailableDays] = useState<Set<string>>(new Set());
  const [closedHolidays, setClosedHolidays] = useState<{ date: string; holiday: string }[]>([]);
  // Loading from the first render on: the server-rendered page has asked for
  // nothing yet, and an empty calendar there used to say "no dates" until the
  // scripts had run and the first answer was in.
  const [availabilityLoading, setAvailabilityLoading] = useState(!previewMode);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  // True once a month's availability has arrived (not just "not loading yet").
  const availabilityLoadedRef = useRef(false);
  const [acceptedTerms, setAcceptedTerms] = useState(() => previewSeed?.acceptedTerms ?? false);
  const [newsletterOptIn, setNewsletterOptIn] = useState(false);
  // Keyed by the field's id (labels may repeat).
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>(() => previewSeed?.customFieldValues ?? {});

  // Re-seed whenever the admin changes the preview step / language / fields.
  // Runs after the lazy initialisers above, so the first paint is already
  // correct and this only handles later changes.
  const firstSeedRef = useRef(true);
  useEffect(() => {
    if (!previewSeed) return;
    if (firstSeedRef.current) { firstSeedRef.current = false; return; }
    setStep(previewSeed.step);
    setDone(previewSeed.done);
    setReservationStatus(previewSeed.reservationStatus);
    setVerificationRequired(previewSeed.verificationRequired);
    setBooking(previewSeed.booking);
    setShowNotes(previewSeed.showNotes);
    setAcceptedTerms(previewSeed.acceptedTerms);
    setCustomFieldValues(previewSeed.customFieldValues);
    setErrors({});
    setSubmitError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSeedKey]);

  const sessionIdRef = useRef<string>("");
  if (!previewMode && !sessionIdRef.current) sessionIdRef.current = getOrCreateSessionId();

  const track = useCallback(
    (event: TrackEvent, extra?: Omit<TrackPayload, "sessionId" | "event">) => {
      if (previewMode || !sessionIdRef.current) return;
      sendTrack(slug, {
        sessionId: sessionIdRef.current,
        event,
        ...extra,
      });
    },
    [slug, previewMode],
  );

  // After a reload: bring back what the guest had entered, and the step the
  // browser history still stands on, as far as the entries carry it. The
  // history is left alone until this has run.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (previewMode) return;
    const saved = readSavedForm(slug);
    if (selection) {
      // A slot from the address wins over the one the guest had before; the
      // entries of the guest step come back, and the form starts on step 1.
      // A day outside the booking window was not taken (selectionDayOk).
      if (saved) {
        const b = saved.booking;
        setBooking((cur) => ({ ...b, date: cur.date, time: cur.time, partySize: cur.partySize }));
        setCustomFieldValues(saved.customFieldValues);
        if (b.notes) setShowNotes(true);
      }
    } else if (saved) {
      const b = saved.booking;
      const partySize = nearestPartySize(b.partySize);
      // A day that has passed in the meantime is not brought back.
      const date = b.date && b.date >= todayStr() ? b.date : "";
      const time = date ? b.time : "";
      setBooking({ ...b, partySize, date, time });
      setFetchPartySize(partySize);
      setCustomFieldValues(saved.customFieldValues);
      if (b.notes) setShowNotes(true);
      if (date) setCalMonth({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) - 1 });
      // Step 3 only without a consent box: consent is not kept.
      const reachable = !date || !time ? 0 : !b.firstName || !b.lastName || !b.email || termsEnabled ? 1 : 2;
      const depth = Math.min(historyDepth(STEP_HISTORY_KEY), reachable);
      if (depth > 0) setStep(STEPS[depth]);
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (previewMode || !restored || done) return;
    writeSavedForm(slug, { booking, customFieldValues });
  }, [slug, previewMode, restored, done, booking, customFieldValues]);

  // The browser's Back button walks the steps instead of leaving the page
  // (and Forward walks them again, as far as they are filled in). Once the
  // booking is sent there is nothing to go back to: the step entries are
  // taken out of the history, so Back does not return to a form that would
  // book a second time.
  useHistoryDepth(
    done ? 0 : STEPS.indexOf(step),
    (depth) => {
      if (done) return false;
      const target = STEPS[depth] ?? "datetime";
      if (target !== "datetime" && (!booking.date || !booking.time)) return false;
      if (target === "confirm" && !validateGuestStep()) return false;
      setStep(target);
    },
    STEP_HISTORY_KEY,
    !previewMode && restored,
  );

  // What is wrong with a name or the address, in the page language. The
  // schema's own messages are German only; an English page showed them.
  function guestFieldError(field: string, value: string): string | null {
    const v = value.trim();
    if (field === "firstName") return v ? null : t.requiredFirstName;
    if (field === "lastName") return v ? null : t.requiredLastName;
    if (field === "email") {
      if (!v) return t.requiredEmail;
      return bookingReservationSchema.shape.email.safeParse(v).success ? null : t.invalidEmail;
    }
    return null;
  }

  function validateField(field: string, value: string) {
    const message = guestFieldError(field, value);
    setErrors((e) => {
      const n = { ...e };
      if (message) n[field] = message;
      else delete n[field];
      return n;
    });
  }

  function validateGuestStep(): boolean {
    const filtered: Record<string, string> = {};
    for (const f of ["firstName", "lastName", "email"] as const) {
      const message = guestFieldError(f, booking[f]);
      if (message) filtered[f] = message;
    }
    if (termsEnabled && !acceptedTerms) {
      filtered.terms = t.requiredAccept;
    }
    for (const field of activeCustomFields) {
      if (field.required && !(customFieldValues[field.id] ?? "").trim()) {
        filtered[`custom:${field.id}`] = t.requiredFieldNamed(field.label);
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

  // The restaurant's today: a guest in another time zone books the
  // restaurant's days, not the days of their own clock.
  const today = todayStr();

  // Fetch monthly availability (mocked in preview mode: every other day)
  useEffect(() => {
    if (previewMode) {
      setAvailableDays(previewAvailableDays(calMonth.year, calMonth.month));
      setAvailabilityLoading(false);
      setAvailabilityError(null);
      return;
    }
    let cancelled = false;
    async function fetchAvailability() {
      setAvailabilityLoading(true);
      setAvailabilityError(null);
      try {
        const data = await api.booking.getAvailability(
          slug,
          calMonth.year,
          calMonth.month + 1,
          fetchPartySize
        );
        if (!cancelled) {
          const closed = (data as { bookingOpen?: boolean }).bookingOpen === false;
          if (closed && reloadIntoClosedPanel()) return;
          const days = new Set(data.availableDays);
          setAvailableDays(days);
          setClosedHolidays(data.closedHolidays ?? []);
          availabilityLoadedRef.current = true;
          // The chosen day stays when it is still free for the new party
          // size (or after a reload); otherwise it is taken back.
          const monthPrefix = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-`;
          setBooking((b) =>
            b.date.startsWith(monthPrefix) && !days.has(b.date) ? { ...b, date: "", time: "" } : b,
          );
          // Never an empty calendar for a closed restaurant: say so.
          if (closed) setAvailabilityError(translateBookingError({ code: "BOOKING_DISABLED" }, lang));
        }
      } catch (err) {
        if (!cancelled) {
          if (isBookingClosed(err) && reloadIntoClosedPanel()) return;
          setAvailableDays(new Set());
          setClosedHolidays([]);
          setAvailabilityError(apiErrorMessage(err, lang, t.slotsLoadError));
        }
      } finally {
        if (!cancelled) setAvailabilityLoading(false);
      }
    }
    fetchAvailability();
    return () => { cancelled = true; };
  }, [slug, calMonth.year, calMonth.month, fetchPartySize, previewMode, lang, t]);

  useEffect(() => {
    if (booking.partySize === fetchPartySize) return;
    const id = setTimeout(() => setFetchPartySize(booking.partySize), 250);
    return () => clearTimeout(id);
  }, [booking.partySize, fetchPartySize]);

  // A later step without a day and a time cannot be: back to the first.
  useEffect(() => {
    if (previewMode || done || step === "datetime") return;
    if (!booking.date || !booking.time) setStep("datetime");
  }, [previewMode, done, step, booking.date, booking.time]);

  useEffect(() => {
    if (!booking.date) {
      setSlots([]);
      return;
    }
    if (previewMode) {
      setSlots(PREVIEW_SLOTS.map((time) => ({ time, available: true, requestMode: false })));
      setSlotsLoading(false);
      setSlotsError(null);
      return;
    }
    let cancelled = false;
    async function fetchSlots() {
      setSlotsLoading(true);
      setSlotsError(null);
      setSlots([]);
      try {
        const data = await api.booking.getSlots(slug, booking.date, fetchPartySize);
        if (!cancelled) {
          const list: Slot[] = data.slots || [];
          setSlots(list);
          // The chosen time stays when it is still offered.
          setBooking((b) =>
            b.time && !list.some((s) => s.available && s.time === b.time) ? { ...b, time: "" } : b,
          );
        }
      } catch (err) {
        if (!cancelled) setSlotsError(apiErrorMessage(err, lang, t.slotsLoadError));
      } finally {
        if (!cancelled) setSlotsLoading(false);
      }
    }
    fetchSlots();
    return () => { cancelled = true; };
  }, [slug, booking.date, fetchPartySize, previewMode, lang, t]);

  function selectDate(dateStr: string) {
    setBooking((b) => ({ ...b, date: dateStr, time: "" }));
    track("date_selected", { date: dateStr, partySize: booking.partySize });
  }

  function selectTime(time: string) {
    setBooking((b) => ({ ...b, time }));
    track("time_selected", { date: booking.date, time, partySize: booking.partySize });
  }

  function changePartySize(n: number) {
    if (n < minPartySize || n > maxPartySize) return;
    // Day and time stay; they are taken back only if the new party size
    // does not fit them (see the two fetches above).
    setBooking((b) => ({ ...b, partySize: n }));
    track("party_size_selected", { partySize: n });
  }

  const daysInMonth = getDaysInMonth(calMonth.year, calMonth.month);
  const firstDay = getFirstDayOfMonth(calMonth.year, calMonth.month);

  // Paging stops at the restaurant's current month and at the end of its
  // booking window: beyond those there is nothing to pick.
  const monthIndex = calMonth.year * 12 + calMonth.month;
  const nowParts = zonedParts();
  const firstMonthIndex = nowParts.year * 12 + (nowParts.month - 1);
  const lastBookable = typeof maxAdvanceDays === "number" && maxAdvanceDays > 0 ? addDaysStr(today, maxAdvanceDays) : null;
  const lastMonthIndex = lastBookable
    ? Number(lastBookable.slice(0, 4)) * 12 + (Number(lastBookable.slice(5, 7)) - 1)
    : firstMonthIndex + 24;
  const canPageBack = monthIndex > firstMonthIndex;
  const canPageForward = monthIndex < lastMonthIndex;

  // The first month a guest sees should have a free day. On the last evening
  // of a month (or with the first days fully booked) the current month has
  // none; the calendar then opens on the next one, once.
  const autoAdvancedRef = useRef(false);
  useEffect(() => {
    if (previewMode || autoAdvancedRef.current) return;
    if (availabilityLoading || availabilityError) return;
    if (monthIndex !== firstMonthIndex) return;
    if (!availabilityLoadedRef.current) return;
    autoAdvancedRef.current = true;
    if (availableDays.size === 0 && canPageForward) {
      setCalMonth((c) => (c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availabilityLoading, availabilityError, availableDays, monthIndex, firstMonthIndex]);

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
    if (previewMode) {
      // No network in the preview: show the configured "done" variant locally.
      setReservationStatus(previewDoneVariant === "pending" ? "pending" : "confirmed");
      setVerificationRequired(previewDoneVariant === "verify");
      setDone(true);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step: "done" } }));
      }
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    track("submit_started", {
      date: booking.date,
      time: booking.time,
      partySize: booking.partySize,
    });
    try {
      // By id only: the label is the restaurant's text and the server knows it.
      const customFieldAnswers = activeCustomFields
        .map((f) => ({ id: f.id, value: (customFieldValues[f.id] ?? "").trim() }))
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
        // The mail comes in the language of this form, not the restaurant's.
        lang,
      });
      setReservationStatus(result.status || "confirmed");
      setVerificationRequired(!!result.verificationRequired);
      setDone(true);
      writeSavedForm(slug, null);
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
        // The form was sent. What the guest has now goes along, so that a
        // website does not count a request or an unconfirmed address as a booking.
        const sentStatus = result.verificationRequired ? "unverified" : result.status === "pending" ? "pending" : "confirmed";
        window.dispatchEvent(new CustomEvent("platzeo:booking-confirmed", { detail: { status: sentStatus } }));
        window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step: "done" } }));
      }
    } catch (err) {
      setSubmitError(apiErrorMessage(err, lang, t.reserveFailed));
      // 400 VALIDATION_FAILED: put the server's per-field messages on the
      // matching inputs and jump back to the guest step so they are visible.
      if (err instanceof ApiError && err.fieldErrors) {
        const mapped: Record<string, string> = {};
        // The server names each problem by a code; shown in the page language.
        const serverTexts = translateBookingFieldErrors(err.body, lang);
        for (const key of GUEST_FIELD_KEYS) {
          const msg = serverTexts[key];
          // Our own text for a field we can check ourselves, else the server's.
          if (typeof msg === "string" && msg.trim()) mapped[key] = guestFieldError(key, booking[key]) ?? msg;
        }
        if (Object.keys(mapped).length > 0) {
          setErrors((e) => ({ ...e, ...mapped }));
          if (mapped.notes) setShowNotes(true);
          setStep("guest");
        }
      }
      track("submit_failed", {
        date: booking.date,
        time: booking.time,
        partySize: booking.partySize,
        meta: {
          error:
            err instanceof ApiError
              ? err.code ?? err.message ?? "unknown"
              : err instanceof Error && err.message
                ? err.message
                : "unknown",
        },
      });
      // Booking was closed between page load and submit: show the panel.
      if (isBookingClosed(err)) reloadIntoClosedPanel();
    } finally {
      setSubmitting(false);
    }
  }

  // The chosen time is one the restaurant takes as a request only (a party
  // above its threshold): the guest is told before the last tap, not after.
  const isRequest = !!booking.time && slots.some((s) => s.time === booking.time && s.requestMode);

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
        <div className="w-16 h-16 rounded-full gradient-primary primary-edge flex items-center justify-center mb-2">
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
        {/* A restaurant's own text replaces ours; the guest should still
            learn that a mail is on its way, and to which address. */}
        {customBody && booking.email && (
          <p className="text-[var(--color-on-surface-variant)] text-xs max-w-xs [overflow-wrap:anywhere]">
            {t.mailSentTo(booking.email)}
          </p>
        )}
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
          // A step the guest has finished shows a tick instead of its number.
          const isDone = i < STEPS.indexOf(step);
          return (
            <div key={s} className="flex items-start flex-1 min-w-0">
              <div className="flex flex-col items-center gap-1 min-w-0">
                <div className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors",
                  isActive
                    ? "gradient-primary primary-edge text-[var(--color-on-primary)]"
                    : isDone
                    ? "bg-[var(--color-primary-text)]/10 text-[var(--color-primary-text)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]"
                )}>
                  {isDone ? (
                    <>
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span className="sr-only">{i + 1} {t.stepDone}</span>
                    </>
                  ) : (
                    i + 1
                  )}
                </div>
                {/* Words stay whole ("Datu / m & / Zeit" in a narrow column of a
                    website, MA-W17); a column under 320 px names only the
                    step the guest is on. */}
                <span className={cn("text-xs text-center leading-tight [overflow-wrap:break-word] hyphens-auto", isActive ? "text-[var(--color-primary-text)] font-medium" : "hidden @xs:block text-[var(--color-on-surface-variant)]")}>
                  {stepLabelList[i]}
                </span>
              </div>
              {i < 2 && (
                <div className="flex-1 min-w-3 h-px bg-[var(--color-surface-container-high)] mx-2 mt-3.5" />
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
            <p id={`${uid}-party-label`} className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">
              {t.persons}
            </p>
            <PartySizePicker
              labelledBy={`${uid}-party-label`}
              variant={guestCountStyle ?? "buttons"}
              value={booking.partySize}
              min={minPartySize}
              max={maxPartySize}
              onChange={changePartySize}
              t={t}
            />
          </div>

          {/* Calendar */}
          {availabilityLoading && availableDays.size === 0 ? (
            <div className="flex items-center gap-2 py-4">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--color-outline)]" />
              <span className="text-sm text-[var(--color-on-surface-variant)]">{t.checkingAvailability}</span>
            </div>
          ) : availabilityError ? (
            <p className="text-sm text-[var(--color-error)] py-2" role="alert">{availabilityError}</p>
          ) : (
          // The calendar stays when a month has no free day. It used to be
          // replaced by a notice without arrows: one click on "previous
          // month" and only a reload brought the calendar back.
          <div>
            <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">
              {t.date}
            </p>
            <div
              aria-busy={availabilityLoading}
              className={cn(
                "bg-[var(--color-surface-container-low)] rounded-lg p-1 @sm:p-2 @md:p-4 transition-opacity",
                availabilityLoading && "opacity-60",
              )}
            >
              <div className="flex items-center justify-between mb-4">
                <button type="button" aria-label={t.prevMonth} disabled={!canPageBack} onClick={() => shiftMonth(-1)} className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors disabled:opacity-30 disabled:pointer-events-none">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)] whitespace-nowrap">
                  {t.months[calMonth.month]} {calMonth.year}
                </span>
                <button type="button" aria-label={t.nextMonth} disabled={!canPageForward} onClick={() => shiftMonth(1)} className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors disabled:opacity-30 disabled:pointer-events-none">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 mb-1">
                {t.daysShort.map((d) => (
                  <div key={d} className="text-center text-xs font-semibold text-[var(--color-on-surface-variant)] py-1">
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
                  const isPast = dateStr < today;
                  const isSelected = booking.date === dateStr;
                  const hasAvailability = availableDays.has(dateStr);
                  const isUnavailable = !isPast && !hasAvailability;
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-label={formatBookingDate(dateStr, lang)}
                      aria-pressed={isSelected}
                      disabled={isPast || isUnavailable}
                      onClick={() => selectDate(dateStr)}
                      className={cn(
                        // On touch a day is at least 44 px high. The explicit width
                        // keeps it the column's: with only the aspect ratio the
                        // 44 px height would widen it, and the grid would leave a
                        // narrow frame (MA-W17).
                        "aspect-square w-full min-w-0 pointer-coarse:min-h-11 flex items-center justify-center text-sm rounded-md transition-colors",
                        isSelected && "gradient-primary text-[var(--color-on-primary)] font-semibold",
                        !isSelected && !isPast && hasAvailability && "bg-[var(--color-primary-text)]/10 text-[var(--color-primary-text)] font-medium hover:bg-[var(--color-primary-text)]/20",
                        isUnavailable && "text-[var(--color-outline)] opacity-40 cursor-not-allowed",
                        isPast && "text-[var(--color-outline)] opacity-40 cursor-not-allowed"
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              {availableDays.size === 0 && !availabilityLoading && (
                <p className="text-sm text-[var(--color-on-surface-variant)] text-center mt-4" role="status">
                  {t.noAvailabilityMonth(booking.partySize)}
                </p>
              )}
              {/* Why these days cannot be chosen. */}
              {closedHolidays.length > 0 && !availabilityLoading && (
                <p className="text-xs text-[var(--color-on-surface-variant)] text-center mt-3">
                  {t.closedHolidays(closedHolidays.map((d) => [d.date, holidayName(d.holiday, lang)] as const))}
                </p>
              )}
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
                  <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                    {t.pickAnother}
                  </p>
                </div>
              ) : (
                <>
                  <p id={`${uid}-time-label`} className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-3">
                    {t.time}
                  </p>
                  <TimeSlotPicker
                    labelledBy={`${uid}-time-label`}
                    variant={timeSlotStyle ?? "buttons"}
                    slots={slots.filter((s) => s.available).map((s) => s.time)}
                    value={booking.time}
                    onChange={selectTime}
                    t={t}
                  />
                  {isRequest && (
                    <p className="text-sm text-[var(--color-on-surface-variant)] mt-3" role="status">
                      {t.requestNotice}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          <Button
            disabled={!booking.date || !booking.time || slotsLoading || booking.partySize !== fetchPartySize}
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
        // A real <form> with named fields and autocomplete tokens, so phones
        // and password managers offer the guest's name, e-mail and number.
        // noValidate: the messages below are ours, in the page language.
        <form
          className="space-y-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (validateGuestStep()) setStep("confirm");
          }}
        >
          {/* Booking summary */}
          <div className="flex items-center justify-between px-4 py-3 bg-[var(--color-surface-container-low)] rounded-lg text-sm">
            <span className="text-[var(--color-on-surface)]">
              {formatBookingDate(booking.date, lang)} · {booking.time}{t.timesUhr ? ` ${t.timesUhr}` : ""} · {booking.partySize} {booking.partySize === 1 ? t.person : t.persons}
            </span>
            <button
              type="button"
              onClick={() => setStep("datetime")}
              className="text-xs text-[var(--color-primary-text)] hover:underline ml-3 flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:-my-2"
            >
              {t.change}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Input
              id={`${uid}-first-name`}
              name="firstName"
              autoComplete="given-name"
              required
              label={t.firstName}
              value={booking.firstName}
              onChange={(e) => setBooking((b) => ({ ...b, firstName: e.target.value }))}
              onBlur={(e) => validateField("firstName", e.target.value)}
              placeholder={t.namePlaceholderFirst}
              error={errors.firstName}
            />
            <Input
              id={`${uid}-last-name`}
              name="lastName"
              autoComplete="family-name"
              required
              label={t.lastName}
              value={booking.lastName}
              onChange={(e) => setBooking((b) => ({ ...b, lastName: e.target.value }))}
              onBlur={(e) => validateField("lastName", e.target.value)}
              placeholder={t.namePlaceholderLast}
              error={errors.lastName}
            />
          </div>
          <Input
            id={`${uid}-email`}
            name="email"
            autoComplete="email"
            inputMode="email"
            required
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
              id={`${uid}-phone`}
              name="phone"
              autoComplete="tel"
              inputMode="tel"
              label={t.phoneOptional}
              type="tel"
              value={booking.phone}
              onChange={(e) => setBooking((b) => ({ ...b, phone: e.target.value }))}
              placeholder="+49 151 …"
              error={errors.phone}
            />
          )}

          {occasionVisible && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${uid}-occasion`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                {t.occasionOptional}
              </label>
              <select
                id={`${uid}-occasion`}
                name="occasion"
                value={booking.occasion}
                onChange={(e) => setBooking((b) => ({ ...b, occasion: e.target.value }))}
                className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
              >
                <option value="">{t.pleaseSelect}</option>
                {resolveOccasionOptions(occasionOptions).map((opt, i) => (
                  <option key={`${i}-${opt}`} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          )}

          {activeCustomFields.map((field) => {
            const errKey = `custom:${field.id}`;
            const inputId = `${uid}-cf-${field.id}`;
            const val = customFieldValues[field.id] ?? "";
            const setVal = (v: string) => {
              setCustomFieldValues((c) => ({ ...c, [field.id]: v }));
              if (errors[errKey] && v.trim()) {
                setErrors((er) => { const n = { ...er }; delete n[errKey]; return n; });
              }
            };
            const labelText = field.required ? `${field.label} *` : field.label;
            if (field.type === "select") {
              return (
                <div key={field.id} className="flex flex-col gap-1">
                  <label htmlFor={inputId} className={CUSTOM_LABEL_CLASS}>
                    {labelText}
                  </label>
                  <select
                    id={inputId}
                    name={`custom-${field.id}`}
                    required={field.required}
                    value={val}
                    onChange={(e) => setVal(e.target.value)}
                    className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
                  >
                    <option value="">{t.pleaseSelect}</option>
                    {usableOptions(field.options).map((opt, i) => (
                      <option key={`${i}-${opt}`} value={opt}>{opt}</option>
                    ))}
                  </select>
                  {errors[errKey] && (
                    <p className="text-xs text-[var(--color-error)]">{errors[errKey]}</p>
                  )}
                </div>
              );
            }
            return (
              <div key={field.id} className="flex flex-col gap-1">
                <label htmlFor={inputId} className={CUSTOM_LABEL_CLASS}>
                  {labelText}
                </label>
                <Input
                  id={inputId}
                  name={`custom-${field.id}`}
                  required={field.required}
                  maxLength={BOOKING_FIELD_LIMITS.customFieldValue}
                  value={val}
                  onChange={(e) => setVal(e.target.value)}
                  error={errors[errKey]}
                />
              </div>
            );
          })}

          {notesVisible && (
            !showNotes ? (
              <button
                type="button"
                onClick={() => setShowNotes(true)}
                className="text-xs text-[var(--color-primary-text)] hover:underline text-left pointer-coarse:min-h-11"
              >
                {t.notesAdd}
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${uid}-notes`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                  {t.notesLabel}
                </label>
                <textarea
                  id={`${uid}-notes`}
                  name="notes"
                  maxLength={1000}
                  value={booking.notes}
                  onChange={(e) => setBooking((b) => ({ ...b, notes: e.target.value }))}
                  placeholder={t.notesPlaceholder}
                  rows={3}
                  className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
                />
                {errors.notes && (
                  <p className="text-xs text-[var(--color-error)]">{errors.notes}</p>
                )}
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
                    className="mt-px w-[18px] h-[18px] flex-shrink-0 accent-[var(--color-primary-text)]"
                  />
                  <span>
                    {t.acceptTermsPrefix}
                    {termsUrl ? (
                      <a
                        href={termsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--color-primary-text)] underline"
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
                    className="mt-px w-[18px] h-[18px] flex-shrink-0 accent-[var(--color-primary-text)]"
                  />
                  <span>{newsletterLabel?.trim() ? newsletterLabel : t.newsletterDefault}</span>
                </label>
              )}
            </div>
          )}

          <PrivacyNote lang={lang} purpose="reservation" restaurantName={restaurantName} privacyUrl={privacyUrl} />

          <div className="flex gap-3 pt-2">
            <Button type="button" variant="secondary" size="lg" onClick={() => setStep("datetime")} className="px-4">
              {t.back}
            </Button>
            <Button
              type="submit"
              disabled={!booking.firstName || !booking.lastName || !booking.email}
              className="flex-1 px-4 whitespace-nowrap"
              size="lg"
            >
              {t.next}
            </Button>
          </div>
        </form>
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
                .map((f) => ({ label: f.label, value: (customFieldValues[f.id] ?? "").trim() }))
                .filter((row) => row.value),
              ...(booking.notes ? [{ label: t.summaryNotes, value: booking.notes }] : []),
            ].map(({ label, value }, i) => (
              // Both sides may wrap, also inside a word: a long field label or
              // an address without spaces used to push the row out of the box.
              // The label does not shrink below its own width (up to 45%):
              // next to a long address "E-Mail" broke into single letters
              // (S2FP-1). Only a label wider than that wraps.
              <div key={`${i}-${label}`} className="flex justify-between gap-4 text-sm">
                <span className="text-[var(--color-on-surface-variant)] shrink-0 max-w-[45%] [overflow-wrap:anywhere]">{label}</span>
                <span className="text-[var(--color-on-surface)] font-medium text-right min-w-0 [overflow-wrap:anywhere]">{value}</span>
              </div>
            ))}
          </div>

          {isRequest && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">{t.requestNotice}</p>
          )}

          {submitError && (
            <p className="text-sm text-[var(--color-error)]">{submitError}</p>
          )}

          <div className="flex gap-3">
            <Button variant="secondary" size="lg" onClick={() => setStep("guest")} className="px-4">
              {t.back}
            </Button>
            <Button onClick={handleReserve} disabled={submitting} className="flex-1 px-4 whitespace-nowrap" size="lg">
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t.sending}
                </span>
              ) : isRequest ? (
                t.requestNow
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

/* ── Preview seed ────────────────────────────────────────────────────────── */

interface PreviewSeed {
  step: Step;
  done: boolean;
  reservationStatus: string;
  verificationRequired: boolean;
  booking: BookingState;
  showNotes: boolean;
  acceptedTerms: boolean;
  customFieldValues: Record<string, string>;
}

function previewSeedFor({
  step,
  doneVariant,
  t,
  occasionVisible,
  occasionOptions,
  customFields,
  partySize,
}: {
  step: BookingPreviewStep;
  doneVariant: BookingPreviewDoneVariant;
  t: ReturnType<typeof getBookingStrings>;
  occasionVisible: boolean;
  occasionOptions?: string[] | null;
  customFields: IdentifiedCustomField[];
  partySize: number;
}): PreviewSeed {
  const withGuest = step !== "datetime";
  const occasionList = resolveOccasionOptions(occasionOptions);
  const customFieldValues: Record<string, string> = {};
  if (withGuest) {
    for (const f of customFields) {
      customFieldValues[f.id] = f.type === "select"
        ? usableOptions(f.options)[0] ?? ""
        : t.previewSampleValue;
    }
  }
  return {
    step: step === "done" ? "confirm" : step,
    done: step === "done",
    reservationStatus: doneVariant === "pending" ? "pending" : "confirmed",
    verificationRequired: doneVariant === "verify",
    booking: {
      date: previewSampleDate(),
      time: PREVIEW_TIME,
      partySize,
      firstName: withGuest ? t.namePlaceholderFirst : "",
      lastName: withGuest ? t.namePlaceholderLast : "",
      email: withGuest ? t.emailPlaceholder : "",
      phone: withGuest ? "+49 151 2345678" : "",
      notes: withGuest ? t.previewSampleNotes : "",
      occasion: withGuest && occasionVisible ? (occasionList[0] ?? "") : "",
    },
    showNotes: withGuest,
    acceptedTerms: withGuest,
    customFieldValues,
  };
}

/* ── Party size variants (admin "guestCountStyle") ───────────────────────── */

function PartySizePicker({
  variant,
  value,
  min,
  max,
  onChange,
  t,
  labelledBy,
}: {
  /** The heading above the picker: it names the select and the groups. */
  labelledBy: string;
  variant: "buttons" | "dropdown" | "stepper";
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  t: ReturnType<typeof getBookingStrings>;
}) {
  const sizes = Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);
  if (variant === "dropdown") {
    return (
      <select
        aria-labelledby={labelledBy}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent appearance-none cursor-pointer"
      >
        {sizes.map((n) => (
          <option key={n} value={n}>
            {n} {n === 1 ? t.person : t.persons}
          </option>
        ))}
      </select>
    );
  }

  if (variant === "stepper") {
    return (
      <div role="group" aria-labelledby={labelledBy} className="inline-flex items-center gap-3 bg-[var(--color-surface-container)] rounded-md px-3 py-1.5">
        <button
          type="button"
          aria-label={t.fewerPersons}
          onClick={() => onChange(value - 1)}
          disabled={value <= min}
          className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-primary-text)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <span className="min-w-8 text-center text-sm font-semibold text-[var(--color-on-surface)]">
          {value}
        </span>
        <button
          type="button"
          aria-label={t.morePersons}
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          className="w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md flex items-center justify-center text-[var(--color-primary-text)] disabled:opacity-30 hover:bg-[var(--color-surface-container-high)] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // default: buttons
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex items-center gap-2 flex-wrap">
      {sizes.map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={value === n}
          onClick={() => onChange(n)}
          className={cn(
            "w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors",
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
  labelledBy,
}: {
  labelledBy: string;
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
        aria-labelledby={labelledBy}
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
      <div role="group" aria-labelledby={labelledBy} className="flex flex-col gap-2">
        {slots.map((time) => (
          <button
            key={time}
            type="button"
            aria-pressed={value === time}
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
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-2">
      {slots.map((time) => (
        <button
          key={time}
          type="button"
          aria-pressed={value === time}
          onClick={() => onChange(time)}
          className={cn(
            "px-3 h-10 pointer-coarse:h-11 rounded-md text-sm font-medium transition-colors",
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
