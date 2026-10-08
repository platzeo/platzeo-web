"use client";

import { use, useState, useEffect, useCallback, useId, useRef } from "react";
import { historyDepth, useHistoryDepth } from "@/components/booking/history-depth";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Loader2, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthButton,
  AuthField,
  AuthMessage,
  authHeadingClass,
  authLinkClass,
  authPageClass,
} from "@/components/marketing/auth";
import { SkipLink } from "@/components/marketing/page-shell";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { PLANS, TRIAL_DAYS, isPlanId } from "@/lib/billing/plans";
import { euro, quotaText, restaurantsText } from "@/lib/billing/plan-texts";
import {
  restaurantNameSchema,
  restaurantSlugSchema,
  slugFromName,
} from "@/lib/organisation/restaurant-input";

/** How long the link in the invite mail works (app/api/signup/route.ts). */
const INVITE_LINK_HOURS = 72;

// ─── Types ───────────────────────────────────────────────────────────

type Step = 1 | 2 | 3 | "success";

interface SignupForm {
  firstName: string;
  lastName: string;
  email: string;
  restaurantName: string;
  slug: string;
  city: string;
  phone: string;
  confirmationMode: "instant" | "request";
  slotIntervalMinutes: 15 | 30 | 60;
  maxPartySize: number;
}

/** The step on which each field of the form is asked. */
const FIELD_STEP: Record<string, 1 | 2 | 3> = {
  firstName: 1,
  lastName: 1,
  email: 1,
  restaurantName: 2,
  slug: 2,
  city: 2,
  phone: 2,
  confirmationMode: 3,
  slotIntervalMinutes: 3,
  maxPartySize: 3,
};

const SLUG_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The form calls the field "Adresse Ihrer Buchungsseite"; "Slug" is a word
// for developers.
const SLUG_TAKEN_MESSAGE = "Diese Adresse ist bereits vergeben. Bitte wählen Sie eine andere.";

const EMPTY_FORM: SignupForm = {
  firstName: "",
  lastName: "",
  email: "",
  restaurantName: "",
  slug: "",
  city: "",
  phone: "",
  confirmationMode: "instant",
  slotIntervalMinutes: 30,
  maxPartySize: 8,
};

/* ── What was typed, kept across a reload and the Back button ──────────── */

// Reloading the page, or leaving it with Back and returning, used to empty
// the wizard. The entries are kept in the tab's session storage: they never
// leave the browser, end with the tab, are not used after two hours and are
// removed once the account is created. The form has no password field.
const DRAFT_KEY = "platzeo:signup_form";
const DRAFT_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Name of the wizard's entries in `history.state` (one per step). */
const STEP_HISTORY_KEY = "platzeoSignupStep";

interface SignupDraft {
  form: SignupForm;
  slugEdited: boolean;
}

function readDraft(): SignupDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as { savedAt?: unknown; slugEdited?: unknown; form?: Record<string, unknown> } | null;
    const f = data?.form;
    if (!data || !f || typeof f !== "object" || typeof data.savedAt !== "number") return null;
    if (Date.now() - data.savedAt > DRAFT_MAX_AGE_MS) {
      window.sessionStorage.removeItem(DRAFT_KEY);
      return null;
    }
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const size = typeof f.maxPartySize === "number" && Number.isInteger(f.maxPartySize) ? f.maxPartySize : 0;
    return {
      slugEdited: data.slugEdited === true,
      form: {
        firstName: text(f.firstName, 100),
        lastName: text(f.lastName, 100),
        email: text(f.email, 254),
        restaurantName: text(f.restaurantName, 200),
        slug: text(f.slug, 100),
        city: text(f.city, 100),
        phone: text(f.phone, 50),
        confirmationMode: f.confirmationMode === "request" ? "request" : "instant",
        slotIntervalMinutes: f.slotIntervalMinutes === 15 || f.slotIntervalMinutes === 60 ? f.slotIntervalMinutes : 30,
        maxPartySize: size >= 1 && size <= 50 ? size : EMPTY_FORM.maxPartySize,
      },
    };
  } catch {
    return null;
  }
}

function writeDraft(draft: SignupDraft | null) {
  try {
    if (draft) window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // No storage (private mode): the wizard works without.
  }
}

/** What is wrong on step 1, by field. Empty when the step can be left. */
function step1Errors(form: SignupForm): Record<string, string> {
  const e: Record<string, string> = {};
  if (!form.firstName.trim()) e.firstName = "Vorname ist erforderlich";
  if (!form.lastName.trim()) e.lastName = "Nachname ist erforderlich";
  if (!form.email.trim()) {
    e.email = "E-Mail ist erforderlich";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    e.email = "Ungültige E-Mail-Adresse";
  }
  return e;
}

// The same rules the server applies (lib/organisation/restaurant-input.ts),
// so a reserved or too short address is refused at its field, and not two
// steps later.
function step2Errors(form: SignupForm): Record<string, string> {
  const e: Record<string, string> = {};
  const name = restaurantNameSchema.safeParse(form.restaurantName);
  if (!name.success) e.restaurantName = name.error.issues[0].message;
  if (!form.slug.trim()) {
    e.slug = "Die Adresse ist erforderlich";
  } else if (!SLUG_FORMAT.test(form.slug)) {
    e.slug = "Nur Kleinbuchstaben, Zahlen und Bindestriche, kein Bindestrich am Anfang oder Ende";
  } else {
    const slug = restaurantSlugSchema.safeParse(form.slug);
    if (!slug.success) e.slug = slug.error.issues[0].message;
  }
  return e;
}

const isEmpty = (errors: Record<string, string>) => Object.keys(errors).length === 0;

// ─── Helpers ─────────────────────────────────────────────────────────

/**
 * What the owner types into the address field, kept to characters an
 * address can have while they type: "Mühle am See" becomes "muehle-am-see".
 * Unlike slugFromName it leaves a hyphen at the end, or nobody could type
 * the next word.
 */
function slugWhileTyping(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-/, "");
}

const STEP_META: Record<1 | 2 | 3, { title: string; subtitle: string }> = {
  1: {
    title: "Willkommen bei platzeo.",
    subtitle: "Erzählen Sie uns kurz von sich. Das dauert weniger als 60 Sekunden.",
  },
  2: {
    title: "Ihr Restaurant.",
    subtitle: "Wie heißt Ihr Betrieb? Die Adresse lässt sich später noch ändern.",
  },
  3: {
    // Soft hyphen: on a phone the word is wider than the column.
    title: "Buchungs\u00adeinstellungen.",
    subtitle: "Diese Einstellungen können jederzeit im Dashboard angepasst werden.",
  },
};

// ─── Sub-components ───────────────────────────────────────────────────

const groupLabelClass = "text-[0.9375rem] font-bold text-[var(--color-on-surface)]";

function ToggleGroup<T extends string>({
  label,
  hint,
  value,
  onChange,
  options,
}: {
  label: string;
  hint?: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className={groupLabelClass}>
        {label}
      </p>
      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
        className="flex gap-1 rounded-md bg-[var(--color-surface-container-low)] p-1"
      >
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={value === opt.value}
            onClick={() => onChange(opt.value)}
            className={cn(
              "min-h-11 flex-1 rounded px-2 text-base font-medium transition-colors duration-150",
              value === opt.value
                ? "bg-[var(--color-primary)] font-bold text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] hover:text-[var(--color-on-surface)]",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {hint && (
        <p id={hintId} className="text-[0.9375rem] leading-snug">
          {hint}
        </p>
      )}
    </div>
  );
}

function NumberStepper({
  label,
  value,
  onChange,
  min = 1,
  max = 30,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  /** What is counted, in the plural: "Personen". */
  unit: string;
}) {
  const labelId = useId();
  const buttonClass =
    "flex h-12 w-12 items-center justify-center rounded-md bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)] transition-colors hover:bg-[var(--color-surface-container)] disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className={groupLabelClass}>
        {label}
      </p>
      <div role="group" aria-labelledby={labelId} className="flex items-center gap-4">
        <button
          type="button"
          aria-label={`Weniger ${unit}`}
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className={buttonClass}
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <p aria-live="polite" className="w-28 text-center">
          <span className="text-3xl font-extrabold text-[var(--color-on-surface)]">{value}</span>{" "}
          <span className="text-[0.9375rem]">{unit}</span>
        </p>
        <button
          type="button"
          aria-label={`Mehr ${unit}`}
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          className={buttonClass}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Shown next to every button that creates the account. No checkbox: the
 * offer is for businesses only (AGB § 1), where terms become part of the
 * contract by a clear reference before it is concluded, and the privacy
 * notice is information, not something to consent to.
 */
function LegalNote() {
  return (
    <p className="text-[0.9375rem] leading-relaxed">
      Mit der Registrierung akzeptieren Sie unsere{" "}
      <a href="/agb" target="_blank" rel="noopener" className="font-medium text-[var(--color-primary)] underline underline-offset-2">
        AGB
      </a>{" "}
      und nehmen die{" "}
      <a
        href="/datenschutz"
        target="_blank"
        rel="noopener"
        className="font-medium text-[var(--color-primary)] underline underline-offset-2"
      >
        Datenschutzerklärung
      </a>{" "}
      zur Kenntnis. Das Angebot richtet sich an Unternehmen.
    </p>
  );
}

const quietButtonClass =
  "min-h-11 text-base font-medium text-[var(--color-on-surface-variant)] underline underline-offset-4 transition-colors hover:text-[var(--color-on-surface)] disabled:cursor-not-allowed disabled:opacity-40";

// ─── Main component ───────────────────────────────────────────────────

export default function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // The pricing page links here with ?plan=<id>. The plan is only noted on
  // the organisation: the trial is the same for every plan, and nothing is
  // charged until the owner books the plan on the billing page.
  const query = use(searchParams);
  // The site calls the largest plan "Max"; its id is `kette`. A link written
  // by hand with the name the visitor read still names the plan.
  const planQuery = Array.isArray(query.plan) ? query.plan[0] : query.plan;
  const planParam = planQuery?.toLowerCase() === "max" ? "kette" : planQuery;
  const chosenPlan = isPlanId(planParam) ? PLANS[planParam] : null;

  const [step, setStep] = useState<Step>(1);
  const [visible, setVisible] = useState(true);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [slugEdited, setSlugEdited] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  // The first step keeps the browser's own focus; later steps and the
  // closing screen move it to their heading, so a screen reader says where
  // the person now is.
  const movedOn = useRef(false);

  const [form, setForm] = useState<SignupForm>(EMPTY_FORM);

  // Smooth step transition
  const goToStep = useCallback(
    (next: Step, nextErrors: Record<string, string> = {}, nextSubmitError: string | null = null) => {
      setVisible(false);
      setTimeout(() => {
        movedOn.current = true;
        setStep(next);
        setErrors(nextErrors);
        setSubmitError(nextSubmitError);
        setVisible(true);
      }, 180);
    },
    [],
  );

  // After a reload, or when the visitor comes back to the page: bring back
  // what was typed and the step the browser history still stands on, as far
  // as the steps before it are filled in. The history is left alone until
  // this has run.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      setForm(draft.form);
      setSlugEdited(draft.slugEdited);
      const reachable = !isEmpty(step1Errors(draft.form)) ? 0 : !isEmpty(step2Errors(draft.form)) ? 1 : 2;
      const depth = Math.min(historyDepth(STEP_HISTORY_KEY), reachable);
      if (depth > 0) setStep((depth + 1) as Step);
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored || step === "success") return;
    writeDraft({ form, slugEdited });
  }, [restored, step, form, slugEdited]);

  // One history entry per step: the browser's Back button walks the steps
  // instead of leaving the page, and Forward walks them again as far as
  // they are filled in. Once the account is created the entries are taken
  // out, so Back does not return to a form that would sign up twice.
  useHistoryDepth(
    step === "success" ? 0 : step - 1,
    (depth) => {
      if (step === "success" || loading) return false;
      const target = Math.min(Math.max(depth, 0), 2);
      if (target >= 1 && !isEmpty(step1Errors(form))) return false;
      if (target >= 2 && !isEmpty(step2Errors(form))) return false;
      movedOn.current = true;
      setErrors({});
      setSubmitError(null);
      setStep((target + 1) as Step);
    },
    STEP_HISTORY_KEY,
    restored,
  );

  useEffect(() => {
    if (!movedOn.current) return;
    // A step that comes back with a refused field puts the focus there.
    const invalid = document.querySelector<HTMLElement>("[aria-invalid='true']");
    (invalid ?? heading.current)?.focus();
  }, [step]);

  // Auto-generate slug from restaurant name until manually edited
  useEffect(() => {
    if (!slugEdited && form.restaurantName) {
      setForm((f) => ({ ...f, slug: slugFromName(f.restaurantName) }));
    }
  }, [form.restaurantName, slugEdited]);

  function setField<K extends keyof SignupForm>(field: K, value: SignupForm[K]) {
    setForm((f) => ({ ...f, [field]: value }));
    setSubmitError(null);
    setErrors((e) => {
      const n = { ...e };
      delete n[field as string];
      return n;
    });
  }

  // ─── Validation ─────────────────────────────────────────────────────

  function validateStep1(): boolean {
    const e = step1Errors(form);
    setErrors(e);
    return isEmpty(e);
  }

  function validateStep2(): boolean {
    const e = step2Errors(form);
    setErrors(e);
    return isEmpty(e);
  }

  // ─── Submit (shared between step 2 skip + step 3) ───────────────────

  async function submit(overrides?: Partial<SignupForm>) {
    setLoading(true);
    setSubmitError(null);

    const payload = { ...form, ...overrides };

    try {
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: payload.firstName,
          lastName: payload.lastName,
          email: payload.email,
          restaurantName: payload.restaurantName,
          slug: payload.slug,
          city: payload.city || undefined,
          phone: payload.phone || undefined,
          confirmationMode: payload.confirmationMode,
          slotIntervalMinutes: payload.slotIntervalMinutes,
          maxPartySize: payload.maxPartySize,
          plan: chosenPlan?.id,
        }),
      });

      // A refusal without a JSON body (a proxy's error page) still needs a
      // sentence on the screen.
      const data: { error?: string; message?: string; errors?: Record<string, string> } =
        await res.json().catch(() => ({}));

      if (!res.ok) {
        showRefusal(res.status, data);
        return;
      }

      // The account has no password yet: the next step is the link in the
      // invite mail. An address that already has an account gets the same
      // answer and a different mail, so the screen must fit both cases.
      setSentTo(payload.email.trim());
      writeDraft(null);
      goToStep("success");
    } catch {
      setSubmitError(
        "Die Verbindung ist fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
      );
    } finally {
      setLoading(false);
    }
  }

  /**
   * Every refusal of the server ends up on the screen: at its field when
   * the server names one (on the step that asks for it), otherwise next to
   * the button that was pressed.
   */
  function showRefusal(
    status: number,
    data: { error?: string; message?: string; errors?: Record<string, string> },
  ) {
    const fieldErrors: Record<string, string> = { ...(data.errors ?? {}) };
    if (data.error === "email_taken") fieldErrors.email = "Diese E-Mail wird bereits verwendet.";
    if (data.error === "slug_taken") fieldErrors.slug = SLUG_TAKEN_MESSAGE;

    const known = Object.keys(fieldErrors).filter((field) => FIELD_STEP[field]);
    if (known.length > 0) {
      const target = Math.min(...known.map((field) => FIELD_STEP[field])) as 1 | 2 | 3;
      if (target === step) {
        setErrors(fieldErrors);
        const first = known.find((field) => FIELD_STEP[field] === target);
        if (first) document.getElementById(`signup-${first}`)?.focus();
      } else {
        goToStep(target, fieldErrors);
      }
      return;
    }

    setSubmitError(
      data.message ||
        (status === 429
          ? "Zu viele Registrierungen. Bitte versuchen Sie es später erneut."
          : "Die Registrierung ist fehlgeschlagen. Bitte versuchen Sie es erneut."),
    );
  }

  // ─── Success screen ──────────────────────────────────────────────────

  if (step === "success") {
    return (
      <main className={cn(authPageClass, "items-center px-5 py-10 sm:justify-center")}>
        <div
          className={cn(
            "w-full max-w-[440px] space-y-6 transition-all duration-300",
            visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4",
          )}
        >
          <Link href="/" aria-label="platzeo Startseite" className="flex min-h-11 items-center">
            <PlatzeoLogo className="h-9 w-auto" />
          </Link>
          <div className="space-y-3">
            <h1 ref={heading} tabIndex={-1} className={cn(authHeadingClass, "outline-none")}>
              Bitte prüfen Sie Ihr Postfach
            </h1>
            <p className="leading-relaxed">
              Wir haben eine E-Mail an{" "}
              <strong className="font-bold text-[var(--color-on-surface)] break-all">
                {sentTo}
              </strong>{" "}
              gesendet. Mit dem Link darin geht es weiter.
            </p>
            <p className="leading-relaxed">
              Für ein neues Konto legen Sie über diesen Link innerhalb von{" "}
              {INVITE_LINK_HOURS} Stunden Ihr Passwort fest und melden sich
              danach an. Gäste können online buchen, sobald Sie
              Öffnungszeiten und Tische eingetragen und die Buchungsseite
              eingeschaltet haben. Die ersten Schritte dazu stehen nach der
              Anmeldung oben auf jeder Seite.
            </p>
            <p className="leading-relaxed">
              Die Testphase dauert {TRIAL_DAYS} Tage. Es wird nichts
              automatisch abgebucht: Einen Tarif buchen Sie nach der
              Anmeldung auf der Seite „Abrechnung“.
            </p>
          </div>
          <p className="leading-relaxed">
            Nichts angekommen? Sehen Sie bitte im Spam-Ordner nach. Einen
            neuen Link erhalten Sie über{" "}
            <Link
              href="/forgot-password"
              className="whitespace-nowrap font-medium text-[var(--color-primary)] underline underline-offset-2"
            >
              Passwort vergessen
            </Link>
            .
          </p>
          <Link href="/login" className={authLinkClass}>
            Zur Anmeldung
          </Link>
        </div>
      </main>
    );
  }

  // ─── Wizard ──────────────────────────────────────────────────────────

  const currentStep = step as 1 | 2 | 3;
  const meta = STEP_META[currentStep];
  const errorBox = submitError && <AuthMessage>{submitError}</AuthMessage>;

  function onSubmit(e: React.FormEvent) {
    // Enter in a field does what the main button of the step does.
    e.preventDefault();
    if (loading) return;
    if (currentStep === 1) {
      if (validateStep1()) goToStep(2);
    } else if (currentStep === 2) {
      if (validateStep2()) goToStep(3);
    } else {
      submit();
    }
  }

  return (
    <div className={authPageClass}>
      <SkipLink />
      <header className="flex h-16 items-center justify-between px-5">
        <div className="flex items-center gap-2">
          {currentStep > 1 && (
            <button
              type="button"
              aria-label="Einen Schritt zurück"
              onClick={() => goToStep((currentStep - 1) as Step)}
              className="-ml-2.5 flex h-11 w-11 items-center justify-center rounded-md text-[var(--color-on-surface-variant)] transition-colors hover:bg-[var(--color-surface-container-low)]"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <Link href="/" aria-label="platzeo Startseite" className="flex min-h-11 items-center">
            <PlatzeoLogo className="h-8 w-auto" />
          </Link>
        </div>
        <Link
          href="/login"
          className="flex min-h-11 items-center font-medium text-[var(--color-on-surface-variant)] transition-colors hover:text-[var(--color-on-surface)]"
        >
          Anmelden
        </Link>
      </header>

      {/* Progress: one bar, and the step in words under it */}
      <div
        role="progressbar"
        aria-label="Fortschritt der Registrierung"
        aria-valuemin={1}
        aria-valuemax={3}
        aria-valuenow={currentStep}
        aria-valuetext={`Schritt ${currentStep} von 3`}
        className="h-1 bg-[var(--color-surface-container-low)]"
      >
        <div
          className="h-full bg-[var(--color-primary)] transition-all duration-500 ease-out"
          style={{ width: `${(currentStep / 3) * 100}%` }}
        />
      </div>

      <main id="inhalt" tabIndex={-1} className="flex flex-1 items-start justify-center px-5 pb-16 pt-10 outline-none">
        <form
          onSubmit={onSubmit}
          noValidate
          className={cn(
            "w-full max-w-[440px] transition-all duration-300",
            visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3",
          )}
        >
          <div className="mb-8">
            <p className="mb-2 text-[0.9375rem]">Schritt {currentStep} von 3</p>
            <h1 ref={heading} tabIndex={-1} className={cn(authHeadingClass, "mb-3 outline-none")}>
              {meta.title}
            </h1>
            <p className="leading-relaxed">{meta.subtitle}</p>
            {currentStep === 1 && (
              <div className="mt-5 space-y-2 text-[0.9375rem] leading-relaxed">
                {chosenPlan && (
                  <p>
                    Gewählter Tarif:{" "}
                    <strong className="font-bold text-[var(--color-on-surface)]">
                      {chosenPlan.name}
                    </strong>
                    , {euro(chosenPlan.priceCents)} pro Monat,{" "}
                    {restaurantsText(chosenPlan)}, {quotaText(chosenPlan)}.{" "}
                    <Link
                      href="/preise"
                      className="font-medium text-[var(--color-primary)] underline underline-offset-2"
                    >
                      Anderen Tarif wählen
                    </Link>
                  </p>
                )}
                <p>
                  Die Testphase dauert {TRIAL_DAYS} Tage, ist kostenlos, hat
                  kein Reservierungslimit und enthält das Treueprogramm. Es
                  wird nichts automatisch abgebucht:{" "}
                  {chosenPlan ? "Den Tarif" : "Einen Tarif"} buchen Sie selbst
                  auf der Seite „Abrechnung“, vor oder nach dem Ende der
                  Testphase.
                </p>
              </div>
            )}
          </div>

          {/* ── Step 1: the person ────────────────────────────── */}
          {currentStep === 1 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 min-[400px]:grid-cols-2 min-[400px]:gap-5">
                <AuthField
                  id="signup-firstName"
                  label="Vorname"
                  value={form.firstName}
                  onChange={(e) => setField("firstName", e.target.value)}
                  placeholder="Maria"
                  autoComplete="given-name"
                  autoFocus
                  error={errors.firstName}
                />
                <AuthField
                  id="signup-lastName"
                  label="Nachname"
                  value={form.lastName}
                  onChange={(e) => setField("lastName", e.target.value)}
                  placeholder="Müller"
                  autoComplete="family-name"
                  error={errors.lastName}
                />
              </div>
              <AuthField
                id="signup-email"
                label="E-Mail-Adresse"
                type="email"
                inputMode="email"
                value={form.email}
                onChange={(e) => setField("email", e.target.value)}
                placeholder="maria@restaurant.de"
                autoComplete="email"
                error={errors.email}
              />
              <div className="space-y-3 pt-2">
                <AuthButton
                  type="submit"
                  disabled={!form.firstName || !form.lastName || !form.email}
                >
                  Weiter
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </AuthButton>
                <p className="text-center text-[0.9375rem]">
                  Keine Kreditkarte, {TRIAL_DAYS} Tage kostenlos, jederzeit
                  kündbar
                </p>
              </div>
            </div>
          )}

          {/* ── Step 2: the restaurant ────────────────────────── */}
          {currentStep === 2 && (
            <div className="space-y-6">
              <AuthField
                id="signup-restaurantName"
                label="Name des Restaurants"
                value={form.restaurantName}
                onChange={(e) => setField("restaurantName", e.target.value)}
                placeholder="Bella Italia Mitte"
                autoComplete="organization"
                error={errors.restaurantName}
              />
              <AuthField
                id="signup-slug"
                label="Adresse Ihrer Buchungsseite"
                value={form.slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setField("slug", slugWhileTyping(e.target.value));
                }}
                placeholder="bella-italia-mitte"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                hint={
                  form.slug ? (
                    <>
                      Ihre Gäste buchen unter{" "}
                      <span className="break-all font-medium text-[var(--color-on-surface)]">
                        {form.slug}.platzeo.de
                      </span>
                    </>
                  ) : (
                    "Kleinbuchstaben, Zahlen und Bindestriche. Daraus wird ihr-name.platzeo.de."
                  )
                }
                error={errors.slug}
              />
              <div className="grid grid-cols-1 gap-6 min-[400px]:grid-cols-2 min-[400px]:gap-5">
                <AuthField
                  id="signup-city"
                  label="Stadt"
                  optional
                  value={form.city}
                  onChange={(e) => setField("city", e.target.value)}
                  placeholder="Berlin"
                  autoComplete="address-level2"
                  error={errors.city}
                />
                <AuthField
                  id="signup-phone"
                  label="Telefon"
                  optional
                  type="tel"
                  inputMode="tel"
                  value={form.phone}
                  onChange={(e) => setField("phone", e.target.value)}
                  placeholder="+49 30 ..."
                  autoComplete="tel"
                  error={errors.phone}
                />
              </div>

              {errorBox}

              <div className="space-y-3 pt-2">
                <AuthButton type="submit" disabled={!form.restaurantName || !form.slug || loading}>
                  Weiter zu den Einstellungen
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </AuthButton>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      if (validateStep2()) submit();
                    }}
                    disabled={!form.restaurantName || !form.slug || loading}
                    className={quietButtonClass}
                  >
                    {loading ? "Konto wird erstellt…" : "Einstellungen überspringen und starten"}
                  </button>
                </div>
                <LegalNote />
              </div>
            </div>
          )}

          {/* ── Step 3: booking settings ──────────────────────── */}
          {currentStep === 3 && (
            <div className="space-y-8">
              <ToggleGroup
                label="Bestätigungsmodus"
                value={form.confirmationMode}
                onChange={(v) => setField("confirmationMode", v)}
                options={[
                  { value: "instant", label: "Sofortbestätigung" },
                  { value: "request", label: "Manuelle Freigabe" },
                ]}
                hint={
                  form.confirmationMode === "instant"
                    ? "Reservierungen werden sofort bestätigt."
                    : "Sie prüfen jede Reservierungsanfrage manuell."
                }
              />

              <ToggleGroup
                label="Zeitslot-Intervall"
                value={String(form.slotIntervalMinutes) as "15" | "30" | "60"}
                onChange={(v) =>
                  setField("slotIntervalMinutes", Number(v) as 15 | 30 | 60)
                }
                options={[
                  { value: "15", label: "15 Min." },
                  { value: "30", label: "30 Min." },
                  { value: "60", label: "60 Min." },
                ]}
              />

              <NumberStepper
                label="Größte Gruppe, die online buchen kann"
                value={form.maxPartySize}
                onChange={(v) => setField("maxPartySize", v)}
                min={2}
                max={30}
                unit="Personen"
              />

              {errorBox}

              <div className="space-y-3 pt-2">
                <AuthButton type="submit" disabled={loading}>
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Konto wird erstellt…
                    </>
                  ) : (
                    <>
                      {TRIAL_DAYS}-Tage-Test starten
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </AuthButton>
                <div className="text-center">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      submit({
                        confirmationMode: "instant",
                        slotIntervalMinutes: 30,
                        maxPartySize: 8,
                      })
                    }
                    className={quietButtonClass}
                  >
                    Standardwerte verwenden
                  </button>
                </div>
                <LegalNote />
              </div>
            </div>
          )}
        </form>
      </main>
    </div>
  );
}
