"use client";

import { useState, useEffect, useId, useRef, useCallback } from "react";
import { Check, Loader2, Mail } from "lucide-react";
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
import { REVIEW_NOTICE } from "@/lib/reviews/rules";
import { historyDepth, useHistoryDepth } from "@/components/booking/history-depth";
import { PrivacyNote } from "@/components/booking/privacy-note";
import { CalendarLinks } from "@/components/booking/calendar-links";
import { GroupRequestForm } from "@/components/booking/group-request-form";
import { guestTexts } from "@/components/booking/guest-texts";
import {
  MonthCalendar,
  PartySizePicker,
  TimeSlotPicker,
  getDaysInMonth,
  nearestFree,
} from "@/components/booking/pickers";
import { WaitlistForm } from "@/components/booking/waitlist-form";
import { calendarLinks, type CalendarVisit } from "@/lib/calendar-file";
import { PaymentFields } from "@/components/booking/payment/payment-fields";
import { paymentTexts } from "@/components/booking/payment/payment-texts";
import { guaranteeHint } from "@/lib/payments/guarantee";
import { usePayment, type PaymentOutcome } from "@/components/booking/payment/use-payment";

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

/**
 * A random value of this tab, sent with the booking: when the answer gets
 * lost and the guest presses again, the server recognises the browser and
 * goes on with the same payment. A new one after each finished booking.
 */
const browserKeyOf = (slug: string) => `platzeo:bk_key:${slug}`;
let keyWithoutStorage: string | null = null;

function browserKey(slug: string): string {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const existing = window.sessionStorage.getItem(browserKeyOf(slug));
    if (existing) return existing;
    const next = fresh();
    window.sessionStorage.setItem(browserKeyOf(slug), next);
    return next;
  } catch {
    return (keyWithoutStorage ??= fresh());
  }
}

function forgetBrowserKey(slug: string) {
  keyWithoutStorage = null;
  try {
    window.sessionStorage.removeItem(browserKeyOf(slug));
  } catch {
    // Nothing was kept.
  }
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
  /** Above the form. The waitlist and the group request have headings of their own. */
  heading?: string | null;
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
  /** Guests can wait for a table on a full day (lib/waitlist). */
  waitlistEnabled?: boolean;
  /** The restaurant asks for a review after the visit (lib/reviews). */
  asksForReview?: boolean;
  /** Areas to choose from; none where there is no choice. */
  areas?: { id: string; name: string }[];
  /** The largest party that can send a request; null: none above the maximum. */
  groupMax?: number | null;
  /** For the calendar entry on the last screen. */
  restaurantAddress?: string | null;
  restaurantPhone?: string | null;
  /** What the restaurant asks for from a party size on: a card or a deposit; null: nothing. */
  guarantee?: { kind: "card" | "deposit"; fromPartySize: number; centsPerPerson: number } | null;
  /** Where the card is entered: in the form, or in a window of our own (embed). */
  paymentPlace?: "page" | "window";
  /** Open with this slot chosen (see BookingSelection). Not in preview mode. */
  initialSelection?: BookingSelection | null;
  /** Where the guest came from, stored as the reservation's channel. */
  from?: "directory";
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
  heading,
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
  waitlistEnabled = false,
  asksForReview = false,
  areas = [],
  groupMax = null,
  restaurantAddress,
  restaurantPhone,
  guarantee = null,
  paymentPlace = "page",
  initialSelection = null,
  from,
  previewMode = false,
  previewStep,
  previewDoneVariant = "confirmed",
}: BookingFormProps) {
  const lang: BookingLang = language === "en" ? "en" : "de";
  const t = getBookingStrings(lang);
  const g = guestTexts(lang);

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
  // The booking existed already: how it stands is in the mail, not on the screen.
  const [repeated, setRepeated] = useState(false);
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
  const [fullDays, setFullDays] = useState<Set<string>>(new Set());
  /** Empty: any area. */
  const [areaId, setAreaId] = useState("");
  /** A time the guest tapped that is fully booked. */
  const [fullTime, setFullTime] = useState("");
  /** The other two ways to a table: the waitlist, a request for a group. */
  const [aside, setAside] = useState<"waitlist" | "group" | null>(null);
  /** The first free day is chosen for the guest, once. */
  const dayPickedRef = useRef(!!initialSelection?.date);
  const [booked, setBooked] = useState<{ id: string; durationMinutes: number } | null>(null);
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
  // Why the guest is back at the first step: the table was held for them and is free again.
  const [heldNotice, setHeldNotice] = useState<string | null>(null);
  const payment = usePayment({
    slug,
    lang,
    place: paymentPlace,
    booking:
      !previewMode && !done && step === "confirm" && guarantee !== null && booking.partySize >= guarantee.fromPartySize
        ? { date: booking.date, time: booking.time, partySize: booking.partySize }
        : null,
  });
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
      if (date) {
        dayPickedRef.current = true;
        setCalMonth({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) - 1 });
      }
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
      window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step, partySize: booking.partySize } }));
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
          fetchPartySize,
          { areaId },
        );
        if (!cancelled) {
          const closed = (data as { bookingOpen?: boolean }).bookingOpen === false;
          if (closed && reloadIntoClosedPanel()) return;
          const days = new Set(data.availableDays);
          const full = new Set(data.fullDays ?? []);
          setAvailableDays(days);
          setFullDays(full);
          setClosedHolidays(data.closedHolidays ?? []);
          availabilityLoadedRef.current = true;
          // The chosen day stays when it is still free for the new party
          // size (or after a reload); otherwise it is taken back.
          const monthPrefix = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-`;
          // On a full day the guest can wait for a table, so it stays then.
          const first = [...days].sort()[0];
          const pickFirst = !dayPickedRef.current && !!first;
          if (pickFirst) dayPickedRef.current = true;
          setBooking((b) => {
            if (b.date.startsWith(monthPrefix) && !days.has(b.date) && !(waitlistEnabled && full.has(b.date))) {
              return { ...b, date: "", time: "" };
            }
            return !b.date && pickFirst ? { ...b, date: first, time: "" } : b;
          });
          // Never an empty calendar for a closed restaurant: say so.
          if (closed) setAvailabilityError(translateBookingError({ code: "BOOKING_DISABLED" }, lang));
        }
      } catch (err) {
        if (!cancelled) {
          if (isBookingClosed(err) && reloadIntoClosedPanel()) return;
          setAvailableDays(new Set());
          setFullDays(new Set());
          setClosedHolidays([]);
          setAvailabilityError(apiErrorMessage(err, lang, t.slotsLoadError));
        }
      } finally {
        if (!cancelled) setAvailabilityLoading(false);
      }
    }
    fetchAvailability();
    return () => { cancelled = true; };
  }, [slug, calMonth.year, calMonth.month, fetchPartySize, areaId, waitlistEnabled, previewMode, lang, t]);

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
      setFullTime("");
      try {
        const data = await api.booking.getSlots(slug, booking.date, fetchPartySize, { areaId });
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
  }, [slug, booking.date, fetchPartySize, areaId, previewMode, lang, t]);

  function selectDate(dateStr: string) {
    dayPickedRef.current = true;
    setBooking((b) => ({ ...b, date: dateStr, time: "" }));
    track("date_selected", { date: dateStr, partySize: booking.partySize });
  }

  function selectTime(time: string) {
    setHeldNotice(null);
    if (slots.some((s) => s.time === time && !s.available)) {
      setFullTime(time);
      setBooking((b) => ({ ...b, time: "" }));
      return;
    }
    setFullTime("");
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

  /** The booking stands: what the guest and the website around the form are told. */
  function finish(status: string, unverified = false) {
    setReservationStatus(status);
    setVerificationRequired(unverified);
    setDone(true);
    writeSavedForm(slug, null);
    forgetBrowserKey(slug);
    track("submit_succeeded", {
      date: booking.date,
      time: booking.time,
      partySize: booking.partySize,
      meta: { status, verificationRequired: unverified, newsletterOptIn },
    });
    // The form was sent. What the guest has now goes along, so that a
    // website does not count a request or an unconfirmed address as a booking.
    const sentStatus = unverified ? "unverified" : status === "pending" ? "pending" : "confirmed";
    window.dispatchEvent(new CustomEvent("platzeo:booking-confirmed", { detail: { status: sentStatus, partySize: booking.partySize } }));
    window.dispatchEvent(new CustomEvent("platzeo:step-changed", { detail: { step: "done", partySize: booking.partySize } }));
  }

  function afterPayment(outcome: PaymentOutcome) {
    if (outcome.kind === "done") finish(outcome.status);
    else if (outcome.kind === "again") setSubmitError(outcome.message);
    else if (outcome.kind === "over") {
      // Everything else the guest has entered stays.
      setHeldNotice(outcome.message);
      setBooking((b) => ({ ...b, time: "" }));
      setStep("datetime");
    }
  }
  useEffect(() => {
    payment.onOutcome.current = afterPayment;
  });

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
    setSubmitError(null);
    const { guarantee } = payment;
    if (guarantee && paymentPlace === "page") {
      // The card first: a typo in it must not hold a table.
      const problem = (await payment.fields.current?.check()) ?? null;
      if (problem) {
        setSubmitError(problem);
        return;
      }
    }
    // Opened with the click, or the browser blocks it.
    const paymentWindow = guarantee && paymentPlace === "window" ? window.open("", "_blank") : null;
    if (paymentWindow) paymentWindow.opener = null;
    setSubmitting(true);
    if (payment.payment) {
      // The table is held already, only the card was refused.
      try {
        afterPayment(await payment.pay(payment.payment));
      } catch (err) {
        setSubmitError(apiErrorMessage(err, lang, t.reserveFailed));
      } finally {
        setSubmitting(false);
      }
      return;
    }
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
        areaId: areaId || undefined,
        guarantee: guarantee?.id,
        browserKey: guarantee ? browserKey(slug) : undefined,
        // The mail comes in the language of this form, not the restaurant's.
        lang,
        reviewNotice: asksForReview ? REVIEW_NOTICE : undefined,
        from,
      });
      setBooked({ id: result.id, durationMinutes: result.durationMinutes });
      if (result.payment) {
        if (paymentWindow) paymentWindow.location.href = result.payment.url;
        afterPayment(await payment.pay(result.payment));
      } else {
        paymentWindow?.close();
        setRepeated(!!result.repeated);
        finish(result.status || "confirmed", !!result.verificationRequired);
      }
    } catch (err) {
      paymentWindow?.close();
      setSubmitError(apiErrorMessage(err, lang, t.reserveFailed));
      if (err instanceof ApiError && err.code === "GUARANTEE_REQUIRED") {
        // The restaurant changed its rule, or the deadline passed meanwhile.
        setSubmitError(paymentTexts(lang).termsChanged);
        payment.reload();
      }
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

  const headingLine = heading ? (
    <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-6">{heading}</h2>
  ) : null;

  if (done) {
    const titleKey: "verify" | "pending" | "confirm" = verificationRequired
      ? "verify"
      : reservationStatus === "pending"
        ? "pending"
        : "confirm";
    const title = repeated
      ? paymentTexts(lang).repeatedTitle
      : titleKey === "verify"
        ? t.verifyTitle
        : titleKey === "pending"
          ? t.pendingTitle
          : t.confirmTitle;
    // Admin-supplied confirmation/pending messages override the default body
    const customBody = repeated
      ? paymentTexts(lang).repeatedBody(booking.email)
      : titleKey === "pending" && pendingMsg
        ? pendingMsg
        : titleKey === "confirm" && confirmationMsg
          ? confirmationMsg
          : null;

    // Only a visit that stands goes into a calendar. The confirmation mail
    // brings the same entry with the link to change it.
    const visit: CalendarVisit | null = booked && titleKey === "confirm"
      ? {
          ...booked,
          sequence: 0,
          date: booking.date,
          time: booking.time,
          partySize: booking.partySize,
          restaurantName: restaurantName ?? "",
          address: restaurantAddress,
          phone: restaurantPhone,
          lang,
        }
      : null;

    return (
      <>
      {headingLine}
      <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
        <div className="w-16 h-16 rounded-full gradient-primary primary-edge flex items-center justify-center mb-2">
          {verificationRequired || repeated ? <Mail className="w-8 h-8 text-[var(--color-on-primary)]" /> : <Check className="w-8 h-8 text-[var(--color-on-primary)]" />}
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
        {customBody && !repeated && booking.email && (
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
        {visit && (
          <CalendarLinks
            links={calendarLinks(visit)}
            file={`/api/booking/${slug}/calendar?${new URLSearchParams({ id: visit.id, date: visit.date, time: visit.time, partySize: String(visit.partySize), lang })}`}
            lang={lang}
          />
        )}
        <Button variant="tertiary" onClick={() => { setDone(false); setRepeated(false); setStep("datetime"); setBooking(b => ({ ...b, date: "", time: "" })); }}>
          {t.anotherBooking}
        </Button>
      </div>
      </>
    );
  }

  const contact = { firstName: booking.firstName, lastName: booking.lastName, email: booking.email, phone: booking.phone };
  const asideProps = {
    house: { slug, lang, phoneVisible, restaurantName, privacyUrl, asksForReview },
    contact,
    onContact: (next: typeof contact) => setBooking((b) => ({ ...b, ...next })),
    onBack: () => setAside(null),
  };
  if (aside === "group" && groupMax) {
    return (
      <GroupRequestForm
        {...asideProps}
        min={maxPartySize + 1}
        max={groupMax}
        maxAdvanceDays={maxAdvanceDays ?? null}
      />
    );
  }
  const takenTimes = slots.filter((s) => !s.available).map((s) => s.time);
  const dayFull = slots.length > 0 && takenTimes.length === slots.length;
  if (aside === "waitlist" && takenTimes.length > 0) {
    return (
      <WaitlistForm
        {...asideProps}
        date={booking.date}
        partySize={booking.partySize}
        times={takenTimes}
        freeTimes={slots.filter((s) => s.available).map((s) => s.time)}
        wanted={fullTime || null}
      />
    );
  }
  const waitlistButton = waitlistEnabled && !previewMode && (
    <Button variant="secondary" onClick={() => setAside("waitlist")} className="pointer-coarse:min-h-11">
      {g.joinWaitlist}
    </Button>
  );
  const nextFreeDay = [...availableDays].sort().find((d) => d > booking.date);

  return (
    <div className="w-full">
      {headingLine}
      {/* Where the guest is. */}
      <ol className="flex flex-wrap gap-x-5 gap-y-1 mb-8 text-sm">
        {([["datetime", stepLabels?.step1 || t.stepDateTime], ["guest", stepLabels?.step2 || t.stepContact], ["confirm", t.stepCheck]] as const).map(([s, label], i) => {
          const isDone = i < STEPS.indexOf(step);
          return (
            <li
              key={s}
              aria-current={step === s ? "step" : undefined}
              className={step === s ? "font-medium text-[var(--color-primary-text)]" : "text-[var(--color-on-surface-variant)]"}
            >
              {label}
              {isDone && <span className="sr-only"> {t.stepDone}</span>}
            </li>
          );
        })}
      </ol>

      {/* Step 1: Date & Time */}
      {step === "datetime" && (
        <div className="space-y-6">
          {heldNotice && (
            <p role="alert" className="text-sm text-[var(--color-on-surface)]">{heldNotice}</p>
          )}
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
            {groupMax !== null && !previewMode && (
              <button
                type="button"
                onClick={() => setAside("group")}
                className="mt-2 inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary-text)] hover:underline"
              >
                {g.groupLink(maxPartySize)}
              </button>
            )}
            {guarantee && guarantee.fromPartySize <= maxPartySize && (
              <p data-testid="guarantee-hint" className="mt-3 text-sm text-[var(--color-on-surface-variant)]">{guaranteeHint(guarantee, lang)}</p>
            )}
          </div>

          {areas.length > 1 && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${uid}-area`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
                {g.area}
              </label>
              <select
                id={`${uid}-area`}
                value={areaId}
                onChange={(e) => setAreaId(e.target.value)}
                className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
              >
                <option value="">{g.anyArea}</option>
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          )}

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
              <MonthCalendar
                year={calMonth.year}
                month={calMonth.month}
                onPage={shiftMonth}
                canPageBack={canPageBack}
                canPageForward={canPageForward}
                available={availableDays}
                full={fullDays}
                fullSelectable={waitlistEnabled}
                value={booking.date}
                onSelect={selectDate}
                lang={lang}
              />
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
              ) : dayFull ? (
                <div className="space-y-3" role="status">
                  <p className="text-sm text-[var(--color-on-surface)]">{g.dayFull}</p>
                  <div className="flex flex-wrap gap-2">
                    {waitlistButton}
                    {nextFreeDay && (
                      <Button variant="secondary" onClick={() => selectDate(nextFreeDay)} className="pointer-coarse:min-h-11">
                        {g.nextFreeDay(g.shortDay(nextFreeDay))}
                      </Button>
                    )}
                  </div>
                </div>
              ) : slots.length === 0 ? (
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
                    slots={slots}
                    value={booking.time || fullTime}
                    onChange={selectTime}
                    t={t}
                    lang={lang}
                  />
                  {fullTime && (
                    <div className="mt-4 space-y-3" role="status">
                      <p className="text-sm text-[var(--color-on-surface)]">{g.timeFull(fullTime)}</p>
                      {/* The buttons right above show them already. */}
                      {timeSlotStyle !== "buttons" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm text-[var(--color-on-surface-variant)]">{g.freeAround}</span>
                          {nearestFree(slots, fullTime).map((time) => (
                            <Button key={time} variant="secondary" onClick={() => selectTime(time)} className="pointer-coarse:min-h-11">
                              {g.uhr(time)}
                            </Button>
                          ))}
                        </div>
                      )}
                      {waitlistButton}
                    </div>
                  )}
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

          <PrivacyNote
            lang={lang}
            purpose="reservation"
            restaurantName={restaurantName}
            privacyUrl={privacyUrl}
            asksForReview={asksForReview}
          />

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

          {isRequest && !payment.guarantee && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">{t.requestNotice}</p>
          )}

          {payment.loadError && (
            <p role="alert" className="text-sm text-[var(--color-error)]">
              {paymentTexts(lang).termsFailed}{" "}
              <button type="button" onClick={payment.reload} className="underline text-[var(--color-primary-text)] pointer-coarse:min-h-11">
                {paymentTexts(lang).retry}
              </button>
            </p>
          )}
          {payment.guarantee && paymentPlace === "page" && (
            <PaymentFields
              ref={payment.fields}
              kind={payment.guarantee.kind}
              amount={payment.guarantee.amount}
              stripe={payment.guarantee.stripe}
              lang={lang}
              onReady={payment.setReady}
            />
          )}
          {payment.guarantee && (
            <p className="text-sm text-[var(--color-on-surface)]" data-testid="payment-terms">{payment.guarantee.text}</p>
          )}
          {paymentPlace === "window" && payment.payment && (
            <p role="status" className="text-sm text-[var(--color-on-surface)]">
              {paymentTexts(lang).otherWindow}{" "}
              <a href={payment.payment.url} target="_blank" rel="noopener" className="underline text-[var(--color-primary-text)]">
                {paymentTexts(lang).openWindow}
              </a>
            </p>
          )}

          {submitError && (
            <p role="alert" className="text-sm text-[var(--color-error)]">{submitError}</p>
          )}

          <div className="flex gap-3">
            <Button variant="secondary" size="lg" onClick={() => setStep("guest")} className={cn("px-4", payment.guarantee && "h-auto min-h-12")}>
              {t.back}
            </Button>
            <Button
              onClick={handleReserve}
              disabled={submitting || payment.asking || payment.loadError || (!!payment.guarantee && !payment.ready) || (paymentPlace === "window" && !!payment.payment)}
              // The words about the card and the amount may need two lines on a phone.
              className={cn("flex-1 px-4", payment.guarantee ? "h-auto min-h-12 py-2" : "whitespace-nowrap")}
              size="lg"
            >
              {submitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t.sending}
                </span>
              ) : payment.guarantee ? (
                payment.guarantee.button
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
