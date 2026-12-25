"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AuthButton,
  AuthField,
  AuthMessage,
  authHeadingClass,
  authPageClass,
} from "@/components/marketing/auth";
import { GoogleButton, OrDivider } from "@/components/marketing/google-button";
import { SkipLink } from "@/components/marketing/page-shell";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { PLANS, TRIAL_DAYS, VAT_INCLUDED_SHORT, type PlanId } from "@/lib/billing/plans";
import { euro, quotaText, restaurantsText } from "@/lib/billing/plan-texts";
import {
  restaurantNameSchema,
  restaurantSlugSchema,
  slugFromName,
} from "@/lib/organisation/restaurant-input";
import { goToStartPage, signInWithTicket } from "@/lib/sign-in-client";

// ─── Types ───────────────────────────────────────────────────────────

interface SignupForm {
  firstName: string;
  lastName: string;
  email: string;
  restaurantName: string;
  slug: string;
}

type GoogleIdentity = { email: string; firstName: string; lastName: string };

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
};

/* ── What was typed, kept across a reload ──────────────────────────────── */

// Reloading the page used to empty the form. The entries are kept in the
// tab's session storage: they never leave the browser, end with the tab, are
// not used after two hours and are removed once the account is created. The
// password is never stored.
const DRAFT_KEY = "platzeo:signup_form";
const DRAFT_MAX_AGE_MS = 2 * 60 * 60 * 1000;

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
    return {
      slugEdited: data.slugEdited === true,
      form: {
        firstName: text(f.firstName, 100),
        lastName: text(f.lastName, 100),
        email: text(f.email, 254),
        restaurantName: text(f.restaurantName, 200),
        slug: text(f.slug, 100),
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
    // No storage (private mode): the form works without.
  }
}

/**
 * What is wrong, by field. Empty when the form can be sent. The restaurant
 * rules are the ones the server applies (lib/organisation/restaurant-input.ts).
 */
function formErrors(form: SignupForm, password: string | null): Record<string, string> {
  const e: Record<string, string> = {};
  if (!form.firstName.trim()) e.firstName = "Vorname ist erforderlich";
  if (!form.lastName.trim()) e.lastName = "Nachname ist erforderlich";
  if (!form.email.trim()) {
    e.email = "E-Mail ist erforderlich";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    e.email = "Ungültige E-Mail-Adresse";
  }
  if (password !== null && password.length < 8) e.password = "Das Passwort muss mindestens 8 Zeichen lang sein";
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

/** The order of the fields on the screen, for putting the focus on the first refused one. */
const FIELD_ORDER = ["firstName", "lastName", "email", "password", "restaurantName", "slug"];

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

/**
 * Shown next to the button that creates the account. No checkbox: the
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

// ─── Main component ───────────────────────────────────────────────────

/**
 * Signup on one screen: the person, a password and the restaurant. The
 * account signs in as soon as it exists; the address is confirmed later by
 * the link in a mail, and only switching the booking page on waits for it.
 * Booking settings have defaults and are changed in the admin.
 */
export function SignupForm({ planId, google }: { planId: PlanId | null; google: boolean }) {
  const router = useRouter();
  const chosenPlan = planId ? PLANS[planId] : null;

  const [form, setForm] = useState<SignupForm>(EMPTY_FORM);
  const [password, setPassword] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [showSlug, setShowSlug] = useState(false);
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [emailTaken, setEmailTaken] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [restored, setRestored] = useState(false);
  // The field that gets the focus once it is rendered and the form is no
  // longer busy (S3CC-1).
  const pendingFocus = useRef<string | null>(null);
  const done = useRef(false);
  /** Something was typed: a draft restored late must not replace it. */
  const touched = useRef(false);

  // After a reload: bring back what was typed, and the identity Google
  // confirmed in this browser, if any, which fills name and address.
  useEffect(() => {
    let cancelled = false;
    const restore = (g: GoogleIdentity | null) => {
      if (cancelled) return;
      // What was typed while the request ran wins over the draft.
      const draft = touched.current ? null : readDraft();
      if (draft) {
        setForm(draft.form);
        setSlugEdited(draft.slugEdited);
        if (draft.slugEdited) setShowSlug(true);
      }
      if (g) {
        setForm((f) => ({
          ...f,
          email: g.email,
          firstName: f.firstName || g.firstName,
          lastName: f.lastName || g.lastName,
        }));
      }
      setIdentity(g);
      setRestored(true);
    };
    fetch("/api/signup", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { google?: GoogleIdentity | null } | null) => restore(data?.google ?? null))
      // Without it the form asks for a password as usual.
      .catch(() => restore(null));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Before the draft was brought back only what a person typed is saved, or
    // the empty form would replace it.
    if ((!restored && !touched.current) || done.current) return;
    writeDraft({ form, slugEdited });
  }, [restored, form, slugEdited]);

  function setField<K extends keyof SignupForm>(field: K, value: SignupForm[K]) {
    touched.current = true;
    setForm((f) => {
      const next = { ...f, [field]: value };
      // The address follows the name until the owner edits it.
      if (field === "restaurantName" && !slugEdited) next.slug = slugFromName(String(value));
      return next;
    });
    setSubmitError(null);
    if (field === "email") setEmailTaken(false);
    setErrors((e) => {
      const n = { ...e };
      delete n[field as string];
      return n;
    });
  }

  function focusFirst(fieldErrors: Record<string, string>) {
    const first = FIELD_ORDER.find((field) => fieldErrors[field]);
    // The address field is folded away until it has something to say.
    if (fieldErrors.slug) setShowSlug(true);
    if (first) pendingFocus.current = first;
  }

  // A timer of 0 ms ran before the folded address field was rendered and
  // while the busy form still had its controls disabled, so the focus stayed
  // on the page (S3CC-1). An effect runs after the render that shows it.
  useEffect(() => {
    if (!pendingFocus.current || loading) return;
    const el = document.getElementById(`signup-${pendingFocus.current}`);
    if (!el) return;
    el.focus();
    pendingFocus.current = null;
  }, [errors, showSlug, loading]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    const needsPassword = !identity || identity.email !== form.email.trim().toLowerCase();
    const found = formErrors(form, needsPassword ? password : null);
    setErrors(found);
    setSubmitError(null);
    setEmailTaken(false);
    if (Object.keys(found).length > 0) {
      focusFirst(found);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          password: needsPassword ? password : undefined,
          restaurantName: form.restaurantName,
          slug: form.slug,
          plan: chosenPlan?.id,
        }),
      });

      // A refusal without a JSON body (a proxy's error page) still needs a
      // sentence on the screen.
      const data: {
        error?: string;
        message?: string;
        errors?: Record<string, string>;
        ticket?: string;
      } = await res.json().catch(() => ({}));

      if (!res.ok) {
        const fieldErrors: Record<string, string> = { ...(data.errors ?? {}) };
        if (data.error === "slug_taken") fieldErrors.slug = SLUG_TAKEN_MESSAGE;
        if (data.error === "email_taken") setEmailTaken(true);
        const known = Object.keys(fieldErrors).filter((field) => FIELD_ORDER.includes(field));
        if (known.length > 0) {
          setErrors(fieldErrors);
          focusFirst(fieldErrors);
        } else {
          setSubmitError(
            data.message ||
              (res.status === 429
                ? "Zu viele Registrierungen. Bitte versuchen Sie es später erneut."
                : "Die Registrierung ist fehlgeschlagen. Bitte versuchen Sie es erneut."),
          );
        }
        setLoading(false);
        return;
      }

      done.current = true;
      writeDraft(null);
      const next = await signInWithTicket(data.ticket);
      if (next) {
        goToStartPage(next);
        return;
      }
      // The account exists; only the automatic sign-in failed.
      router.push(`/login?email=${encodeURIComponent(form.email.trim())}`);
    } catch {
      setSubmitError(
        "Die Verbindung ist fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
      );
      setLoading(false);
    }
  }

  const viaGoogle = !!identity && identity.email === form.email.trim().toLowerCase();

  return (
    <div className={authPageClass}>
      <SkipLink />
      <header className="flex h-16 items-center justify-between px-5">
        <Link href="/" aria-label="platzeo Startseite" className="flex min-h-11 items-center">
          <PlatzeoLogo className="h-8 w-auto" />
        </Link>
        <Link
          href="/login"
          className="flex min-h-11 items-center font-medium text-[var(--color-on-surface-variant)] transition-colors hover:text-[var(--color-on-surface)]"
        >
          Anmelden
        </Link>
      </header>

      <main id="inhalt" tabIndex={-1} className="flex flex-1 items-start justify-center px-5 pb-16 pt-6 outline-none sm:pt-10">
        <form onSubmit={onSubmit} noValidate className="w-full max-w-[440px]">
          <div className="mb-8">
            <h1 className={cn(authHeadingClass, "mb-3")}>Willkommen bei platzeo.</h1>
            <p className="leading-relaxed">
              Ein Formular, danach sind Sie im Dashboard. Öffnungszeiten und Tische tragen Sie dort ein.
            </p>
            <div className="mt-5 space-y-2 text-[0.9375rem] leading-relaxed">
              {chosenPlan && (
                <p>
                  Gewählter Tarif:{" "}
                  <strong className="font-bold text-[var(--color-on-surface)]">{chosenPlan.name}</strong>,{" "}
                  {euro(chosenPlan.priceCents)} pro Monat {VAT_INCLUDED_SHORT}, {restaurantsText(chosenPlan)}, {quotaText(chosenPlan)}.{" "}
                  <Link href="/preise" className="font-medium text-[var(--color-primary)] underline underline-offset-2">
                    Anderen Tarif wählen
                  </Link>
                </p>
              )}
              <p>
                Die Testphase dauert {TRIAL_DAYS} Tage, ist kostenlos, hat kein Reservierungslimit und enthält das
                Treueprogramm. Es wird nichts automatisch abgebucht: {chosenPlan ? "Den Tarif" : "Einen Tarif"} buchen
                Sie selbst auf der Seite „Abrechnung“, vor oder nach dem Ende der Testphase.
              </p>
            </div>
          </div>

          {google && !identity && (
            <>
              <GoogleButton />
              <OrDivider />
            </>
          )}

          <div className="space-y-6">
            {viaGoogle && (
              <AuthMessage tone="info">
                Google hat Ihre Adresse bestätigt. Sie brauchen kein Passwort und melden sich später mit Google
                oder einem Code per E-Mail an.
              </AuthMessage>
            )}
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
              autoComplete="username"
              error={errors.email}
            />
            {emailTaken && (
              <Link
                href={`/login?email=${encodeURIComponent(form.email.trim())}`}
                className="-mt-4 inline-flex min-h-11 items-center font-medium text-[var(--color-primary)] underline underline-offset-2"
              >
                Mit dieser Adresse anmelden
              </Link>
            )}
            {!viaGoogle && (
              <AuthField
                id="signup-password"
                label="Passwort"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrors((er) => {
                    const n = { ...er };
                    delete n.password;
                    return n;
                  });
                }}
                hint="Mindestens 8 Zeichen"
                autoComplete="new-password"
                error={errors.password}
              />
            )}
            <AuthField
              id="signup-restaurantName"
              label="Name des Restaurants"
              value={form.restaurantName}
              onChange={(e) => setField("restaurantName", e.target.value)}
              placeholder="Bella Italia Mitte"
              autoComplete="organization"
              error={errors.restaurantName}
              hint={
                !showSlug && form.slug ? (
                  <>
                    Ihre Gäste buchen unter{" "}
                    <span className="break-all font-medium text-[var(--color-on-surface)]">{form.slug}.platzeo.de</span>{" "}
                    <button
                      type="button"
                      onClick={() => setShowSlug(true)}
                      className="cursor-pointer font-medium text-[var(--color-primary)] underline underline-offset-2"
                    >
                      Adresse ändern
                    </button>
                  </>
                ) : undefined
              }
            />
            {showSlug && (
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
                      <span className="break-all font-medium text-[var(--color-on-surface)]">{form.slug}.platzeo.de</span>
                    </>
                  ) : (
                    "Kleinbuchstaben, Zahlen und Bindestriche. Daraus wird ihr-name.platzeo.de."
                  )
                }
                error={errors.slug}
              />
            )}

            {submitError && <AuthMessage>{submitError}</AuthMessage>}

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
              <p className="text-center text-[0.9375rem]">
                Keine Kreditkarte, {TRIAL_DAYS} Tage kostenlos, jederzeit kündbar
              </p>
              <LegalNote />
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
