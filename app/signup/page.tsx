"use client";

import { use, useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Mail,
  Minus,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PLANS, TRIAL_DAYS, isPlanId } from "@/lib/billing/plans";
import { euro, quotaText, restaurantsText } from "@/lib/billing/plan-texts";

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

// ─── Helpers ─────────────────────────────────────────────────────────

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const STEP_META: Record<
  1 | 2 | 3,
  { label: string; title: string; subtitle: string }
> = {
  1: {
    label: "Grundlagen",
    title: "Willkommen bei platzeo.",
    subtitle:
      "Erzählen Sie uns kurz von sich - dauert weniger als 60 Sekunden.",
  },
  2: {
    label: "Restaurant",
    title: "Ihr Restaurant.",
    subtitle: "Wie heißt Ihr Betrieb? Die URL lässt sich später noch ändern.",
  },
  3: {
    label: "Einstellungen",
    title: "Buchungseinstellungen.",
    subtitle:
      "Diese Einstellungen können jederzeit im Dashboard angepasst werden.",
  },
};

// ─── Sub-components ───────────────────────────────────────────────────

function FieldLabel({
  children,
  optional,
}: {
  children: React.ReactNode;
  optional?: boolean;
}) {
  return (
    <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] flex items-center gap-2">
      {children}
      {optional && (
        <span className="normal-case font-normal tracking-normal text-[var(--color-outline)] capitalize">
          optional
        </span>
      )}
    </label>
  );
}

function FieldInput({
  label,
  optional,
  error,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  optional?: boolean;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <FieldLabel optional={optional}>{label}</FieldLabel>}
      <input
        className={cn(
          "input-underline w-full py-2.5 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent",
          error && "border-b-[var(--color-error)]",
          className,
        )}
        {...props}
      />
      {error && <p className="text-xs text-[var(--color-error)]">{error}</p>}
    </div>
  );
}

function ToggleGroup<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <FieldLabel>{label}</FieldLabel>
      <div className="flex rounded-lg overflow-hidden border border-[var(--color-surface-container-high)]">
        {options.map((opt, i) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex-1 py-2.5 text-sm font-medium transition-all duration-150",
              i > 0 && "border-l border-[var(--color-surface-container-high)]",
              value === opt.value
                ? "gradient-primary text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumberStepper({
  label,
  value,
  onChange,
  min = 1,
  max = 30,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <FieldLabel>{label}</FieldLabel>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className="w-10 h-10 rounded-full border border-[var(--color-surface-container-high)] flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <div className="w-20 text-center">
          <span className="font-display text-3xl font-bold text-[var(--color-on-surface)]">
            {value}
          </span>
          {suffix && (
            <span className="text-xs text-[var(--color-outline)] ml-1">
              {suffix}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          className="w-10 h-10 rounded-full border border-[var(--color-surface-container-high)] flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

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
  const planParam = Array.isArray(query.plan) ? query.plan[0] : query.plan;
  const chosenPlan = isPlanId(planParam) ? PLANS[planParam] : null;

  const [step, setStep] = useState<Step>(1);
  const [visible, setVisible] = useState(true);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [slugEdited, setSlugEdited] = useState(false);
  const [sentTo, setSentTo] = useState("");

  const [form, setForm] = useState<SignupForm>({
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
  });

  // Smooth step transition
  const goToStep = useCallback(
    (next: Step, nextErrors: Record<string, string> = {}) => {
      setVisible(false);
      setTimeout(() => {
        setStep(next);
        setErrors(nextErrors);
        setSubmitError(null);
        setVisible(true);
      }, 180);
    },
    [],
  );

  // Auto-generate slug from restaurant name until manually edited
  useEffect(() => {
    if (!slugEdited && form.restaurantName) {
      setForm((f) => ({ ...f, slug: slugify(f.restaurantName) }));
    }
  }, [form.restaurantName, slugEdited]);

  function setField<K extends keyof SignupForm>(
    field: K,
    value: SignupForm[K],
  ) {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => {
      const n = { ...e };
      delete n[field as string];
      return n;
    });
  }

  // ─── Validation ─────────────────────────────────────────────────────

  function validateStep1(): boolean {
    const e: Record<string, string> = {};
    if (!form.firstName.trim()) e.firstName = "Vorname ist erforderlich";
    if (!form.lastName.trim()) e.lastName = "Nachname ist erforderlich";
    if (!form.email.trim()) {
      e.email = "E-Mail ist erforderlich";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      e.email = "Ungültige E-Mail-Adresse";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateStep2(): boolean {
    const e: Record<string, string> = {};
    if (!form.restaurantName.trim())
      e.restaurantName = "Restaurantname ist erforderlich";
    if (!form.slug.trim()) {
      e.slug = "URL-Slug ist erforderlich";
    } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug)) {
      e.slug = "Nur Kleinbuchstaben, Zahlen und Bindestriche";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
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

      const data = await res.json();

      if (!res.ok) {
        if (data.error === "email_taken") {
          goToStep(1, { email: "Diese E-Mail wird bereits verwendet." });
        } else if (data.error === "slug_taken") {
          goToStep(2, { slug: "Dieser URL-Slug ist bereits vergeben." });
        } else {
          setSubmitError(data.message || "Ein Fehler ist aufgetreten.");
        }
        return;
      }

      // The account has no password yet: the next step is the link in the
      // invite mail. An address that already has an account gets the same
      // answer and a different mail, so the screen must fit both cases.
      setSentTo(payload.email.trim());
      goToStep("success");
    } catch {
      setSubmitError(
        "Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.",
      );
    } finally {
      setLoading(false);
    }
  }

  // ─── Progress ────────────────────────────────────────────────────────

  const numericStep = step === "success" ? 4 : (step as number);
  const progressPct = ((numericStep - 1) / 3) * 100;

  // ─── Success screen ──────────────────────────────────────────────────

  if (step === "success") {
    return (
      <div className="min-h-screen bg-[var(--color-surface-container-lowest)] flex flex-col">
        <div className="h-0.5 bg-[var(--color-primary)]" />
        <div className="flex-1 flex items-center justify-center px-6 py-16">
          <div
            className={cn(
              "text-center space-y-6 max-w-sm transition-all duration-300",
              visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4",
            )}
          >
            <div className="flex justify-center">
              <div
                className="w-20 h-20 rounded-full gradient-primary flex items-center justify-center"
                style={{
                  animation:
                    "popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards",
                }}
              >
                <Mail className="w-9 h-9 text-white" strokeWidth={2} />
              </div>
            </div>
            <div className="space-y-3">
              <h1 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
                Bitte prüfen Sie Ihr Postfach
              </h1>
              <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                Wir haben eine E-Mail an{" "}
                <strong className="font-semibold text-[var(--color-on-surface)] break-all">
                  {sentTo}
                </strong>{" "}
                gesendet. Mit dem Link darin geht es weiter.
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                Für ein neues Konto legen Sie über diesen Link innerhalb von{" "}
                {INVITE_LINK_HOURS} Stunden Ihr Passwort fest und melden sich
                danach an.
              </p>
              <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                Die Testphase dauert {TRIAL_DAYS} Tage. Es wird nichts
                automatisch abgebucht: Einen Tarif buchen Sie nach der
                Anmeldung auf der Seite „Abrechnung“.
              </p>
            </div>
            <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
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
            <Link
              href="/login"
              className="inline-flex text-sm font-medium text-[var(--color-primary)] hover:opacity-80 transition-opacity"
            >
              Zur Anmeldung
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ─── Wizard ──────────────────────────────────────────────────────────

  const currentStep = step as 1 | 2 | 3;
  const meta = STEP_META[currentStep];

  return (
    <div className="min-h-screen bg-[var(--color-surface-container-lowest)] flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between px-6 h-14 border-b border-[var(--color-surface-container)]">
        <div className="flex items-center gap-3">
          {currentStep > 1 && (
            <button
              type="button"
              onClick={() => goToStep((currentStep - 1) as Step)}
              className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <img
            src="/logos/platzeo-header.svg"
            alt="platzeo"
            className="h-8 w-auto"
          />
        </div>
        <div className="flex items-center gap-4">
          <span className="text-xs text-[var(--color-outline)] hidden sm:block">
            Schritt {currentStep} von 3
          </span>
          <Link
            href="/login"
            className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors"
          >
            Anmelden
          </Link>
        </div>
      </header>

      {/* Progress bar */}
      <div className="h-0.5 bg-[var(--color-surface-container-high)]">
        <div
          className="h-full bg-[var(--color-primary)] transition-all duration-500 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Step dots */}
      <div className="flex justify-center gap-1.5 pt-5">
        {([1, 2, 3] as const).map((s) => (
          <div
            key={s}
            className={cn(
              "h-1 rounded-full transition-all duration-300",
              s === currentStep
                ? "w-6 bg-[var(--color-primary)]"
                : s < currentStep
                  ? "w-3 bg-[var(--color-primary)]/40"
                  : "w-3 bg-[var(--color-surface-container-high)]",
            )}
          />
        ))}
      </div>

      {/* Content */}
      <main className="flex-1 flex items-start justify-center px-4 pt-10 pb-16">
        <div
          className={cn(
            "w-full max-w-md transition-all duration-300",
            visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3",
          )}
        >
          {/* Heading */}
          <div className="mb-8">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] mb-2">
              {meta.label}
            </p>
            <h1 className="font-display text-3xl font-bold text-[var(--color-on-surface)] leading-tight mb-2">
              {meta.title}
            </h1>
            <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
              {meta.subtitle}
            </p>
            {currentStep === 1 && (
              <div className="mt-5 space-y-2 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                {chosenPlan && (
                  <p>
                    Gewählter Tarif:{" "}
                    <strong className="font-semibold text-[var(--color-on-surface)]">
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

          {/* ── Step 1: Grundlagen ────────────────────────────── */}
          {currentStep === 1 && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-5">
                <FieldInput
                  label="Vorname"
                  value={form.firstName}
                  onChange={(e) => setField("firstName", e.target.value)}
                  placeholder="Maria"
                  autoComplete="given-name"
                  autoFocus
                  error={errors.firstName}
                />
                <FieldInput
                  label="Nachname"
                  value={form.lastName}
                  onChange={(e) => setField("lastName", e.target.value)}
                  placeholder="Müller"
                  autoComplete="family-name"
                  error={errors.lastName}
                />
              </div>
              <FieldInput
                label="E-Mail-Adresse"
                type="email"
                value={form.email}
                onChange={(e) => setField("email", e.target.value)}
                placeholder="maria@restaurant.de"
                autoComplete="email"
                error={errors.email}
              />
              <div className="pt-2 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    if (validateStep1()) goToStep(2);
                  }}
                  disabled={!form.firstName || !form.lastName || !form.email}
                  className="w-full gradient-primary text-white font-medium h-12 rounded-md flex items-center justify-center gap-2 text-base hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Weiter
                  <ArrowRight className="w-4 h-4" />
                </button>
                <p className="text-center text-xs text-[var(--color-outline)]">
                  Keine Kreditkarte · {TRIAL_DAYS} Tage kostenlos · Jederzeit
                  kündbar
                </p>
              </div>
            </div>
          )}

          {/* ── Step 2: Restaurant ────────────────────────────── */}
          {currentStep === 2 && (
            <div className="space-y-6">
              <FieldInput
                label="Name des Restaurants"
                value={form.restaurantName}
                onChange={(e) => setField("restaurantName", e.target.value)}
                placeholder="Bella Italia Mitte"
                autoFocus
                error={errors.restaurantName}
              />
              <div>
                <FieldInput
                  label="Ihre Buchungs-URL"
                  value={form.slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setField("slug", e.target.value);
                  }}
                  placeholder="bella-italia-mitte"
                  error={errors.slug}
                />
                {form.slug && !errors.slug && (
                  <p className="text-xs text-[var(--color-outline)] mt-1.5 font-mono">
                    → {form.slug}.platzeo.de
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-5">
                <FieldInput
                  label="Stadt"
                  optional
                  value={form.city}
                  onChange={(e) => setField("city", e.target.value)}
                  placeholder="Berlin"
                />
                <FieldInput
                  label="Telefon"
                  optional
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setField("phone", e.target.value)}
                  placeholder="+49 30 ..."
                />
              </div>
              <div className="pt-2 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    if (validateStep2()) goToStep(3);
                  }}
                  disabled={!form.restaurantName || !form.slug}
                  className="w-full gradient-primary text-white font-medium h-12 rounded-md flex items-center justify-center gap-2 text-base hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Weiter zu den Einstellungen
                  <ArrowRight className="w-4 h-4" />
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      if (validateStep2()) submit();
                    }}
                    disabled={!form.restaurantName || !form.slug || loading}
                    className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Einstellungen überspringen & starten →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Step 3: Buchungseinstellungen ─────────────────── */}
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
              />
              <p className="text-xs text-[var(--color-outline)] -mt-4">
                {form.confirmationMode === "instant"
                  ? "Reservierungen werden sofort bestätigt."
                  : "Sie prüfen jede Reservierungsanfrage manuell."}
              </p>

              <ToggleGroup
                label="Zeitslot-Intervall"
                value={String(form.slotIntervalMinutes) as "15" | "30" | "60"}
                onChange={(v) =>
                  setField("slotIntervalMinutes", Number(v) as 15 | 30 | 60)
                }
                options={[
                  { value: "15", label: "15 Min" },
                  { value: "30", label: "30 Min" },
                  { value: "60", label: "60 Min" },
                ]}
              />

              <NumberStepper
                label="Max. Personenanzahl (Online)"
                value={form.maxPartySize}
                onChange={(v) => setField("maxPartySize", v)}
                min={2}
                max={30}
                suffix="Pers."
              />

              {submitError && (
                <div className="rounded-md bg-[var(--color-error-container)] px-4 py-3">
                  <p className="text-sm text-[var(--color-on-error-container)]">
                    {submitError}
                  </p>
                </div>
              )}

              <div className="pt-2 space-y-3">
                <button
                  type="button"
                  onClick={() => submit()}
                  disabled={loading}
                  className="w-full gradient-primary text-white font-medium h-12 rounded-md flex items-center justify-center gap-2 text-base hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Konto wird erstellt…
                    </>
                  ) : (
                    <>
                      {TRIAL_DAYS}-Tage-Test starten
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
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
                    className="text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Standardwerte verwenden →
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
