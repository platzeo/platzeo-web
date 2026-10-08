"use client";

import { useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { PrivacyNote } from "@/components/booking/privacy-note";

type FieldName = "firstName" | "lastName" | "email" | "phone" | "consent";

/**
 * The public sign-up form for a loyalty card. Texts come from the
 * restaurant's booking language; the server answers in the same language,
 * with a sentence per field.
 */
export function LoyaltySignupForm({
  slug,
  lang,
  requirePhone = false,
  consentText,
  privacyUrl,
  restaurantName,
  hasWallet = false,
}: {
  slug: string;
  lang: GuestLang;
  /** Mirrors program.signupRequirePhone - the API rejects without it. */
  requirePhone?: boolean;
  /** program.signupConsentText; falls back to the default sentence. */
  consentText?: string | null;
  /** The restaurant's privacy policy, linked under the form. */
  privacyUrl?: string | null;
  /** Named in the privacy sentence under the form. */
  restaurantName?: string | null;
  /** This server can produce wallet passes, so the mail carries the buttons. */
  hasWallet?: boolean;
}) {
  const t = getLoyaltyStrings(lang);
  const id = useId();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<null | { emailSent: boolean; email: string }>(null);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  // A double click or a second Enter must not send twice.
  const sending = useRef(false);

  function clear(field: FieldName) {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    const local: Partial<Record<FieldName, string>> = {};
    if (!firstName.trim()) local.firstName = t.errFirstName;
    if (!lastName.trim()) local.lastName = t.errLastName;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) local.email = t.errEmail;
    if (requirePhone && !phone.trim()) local.phone = t.errPhoneRequired;
    if (!consent) local.consent = t.errConsent;
    setErrors(local);
    setError(null);
    if (Object.keys(local).length > 0) return;

    sending.current = true;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/${slug}/loyalty/cards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          consent: true,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        errors?: Partial<Record<FieldName, string>>;
        emailSent?: boolean;
      } | null;
      if (!res.ok) {
        // The server answers in this page's language.
        if (body?.errors && typeof body.errors === "object") setErrors(body.errors);
        setError(typeof body?.error === "string" && body.error ? body.error : t.errGeneric);
        return;
      }
      setDone({ emailSent: body?.emailSent !== false, email: email.trim() });
    } catch {
      setError(t.errConnection);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div role="status" className="py-2" data-testid="loyalty-signup-done">
        <p className="font-display text-lg font-semibold">{done.emailSent ? t.doneTitle : t.doneNoMailTitle}</p>
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 break-words">
          {done.emailSent ? t.doneBody(done.email) : t.doneNoMailBody}
          {done.emailSent && hasWallet ? ` ${t.doneBodyWallet}` : ""}
        </p>
      </div>
    );
  }

  const inputCls =
    "w-full h-12 px-3 text-base rounded-md border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text,var(--color-primary))]";

  const field = (
    name: Exclude<FieldName, "consent">,
    label: string,
    value: string,
    set: (v: string) => void,
    props: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div>
      <label htmlFor={`${id}-${name}`} className="block text-sm font-medium mb-1">
        {label}
      </label>
      <input
        id={`${id}-${name}`}
        name={name}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          clear(name);
        }}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `${id}-${name}-error` : undefined}
        className={`${inputCls} ${errors[name] ? "border-[var(--color-error)]" : ""}`}
        {...props}
      />
      {errors[name] && (
        <p id={`${id}-${name}-error`} role="alert" className="text-sm text-[var(--color-error)] mt-1">
          {errors[name]}
        </p>
      )}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("firstName", t.firstName, firstName, setFirstName, { autoComplete: "given-name", maxLength: 100, required: true })}
        {field("lastName", t.lastName, lastName, setLastName, { autoComplete: "family-name", maxLength: 100, required: true })}
      </div>
      {field("email", t.email, email, setEmail, { type: "email", inputMode: "email", autoComplete: "email", maxLength: 255, required: true })}
      {field("phone", requirePhone ? t.phone : t.phoneOptional, phone, setPhone, { type: "tel", autoComplete: "tel", maxLength: 50, required: requirePhone })}

      <div>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            name="consent"
            checked={consent}
            onChange={(e) => {
              setConsent(e.target.checked);
              clear("consent");
            }}
            aria-invalid={errors.consent ? true : undefined}
            className="mt-0.5 w-5 h-5 shrink-0 accent-[var(--color-primary)]"
          />
          <span className="text-sm text-[var(--color-on-surface-variant)] whitespace-pre-line break-words min-w-0">
            {consentText?.trim() || t.consentDefault}
          </span>
        </label>
        {errors.consent && (
          <p role="alert" className="text-sm text-[var(--color-error)] mt-1">
            {errors.consent}
          </p>
        )}
      </div>

      {error && !Object.values(errors).includes(error) && (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="gradient-primary w-full h-12 rounded-md font-semibold text-[var(--color-on-primary)] disabled:opacity-60 flex items-center justify-center gap-2"
      >
        {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
        {submitting ? t.submitting : t.submit}
      </button>
      {/* Who gets the details and where the privacy information is: the
          restaurant's own policy, or Platzeo's notice when it has linked none. */}
      <PrivacyNote lang={lang} purpose="signup" restaurantName={restaurantName} privacyUrl={privacyUrl} />
    </form>
  );
}
