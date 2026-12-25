"use client";

/** Name, e-mail and phone for the short forms next to the booking form, and how they are sent. */
import { useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { PrivacyNote } from "@/components/booking/privacy-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getBookingStrings,
  translateBookingError,
  translateBookingFieldErrors,
  type BookingLang,
} from "@/lib/booking-i18n";
import { REVIEW_NOTICE } from "@/lib/reviews/rules";
import { isEmail } from "@/lib/guest-email";
import { guestTexts } from "./guest-texts";
import { focusFirstProblem } from "./use-step-focus";

export interface Contact {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}

/** Where a form sends its details, and whose they are then. */
export interface GuestFormHouse {
  slug: string;
  lang: BookingLang;
  phoneVisible: boolean;
  phoneRequired: boolean;
  restaurantName?: string | null;
  privacyUrl?: string | null;
  asksForReview?: boolean;
}

/**
 * The contact part, the button and the errors of a form that sends its
 * details to one route. `extra` checks and adds the form's own fields.
 */
export function ContactForm<Answer>({
  house,
  path,
  contact,
  onContact,
  extra,
  submitLabel,
  onBack,
  onDone,
  children,
}: {
  house: GuestFormHouse;
  /** The route below /api/booking/<slug>/ */
  path: string;
  contact: Contact;
  onContact: (contact: Contact) => void;
  /** The form's own fields, or null when one of them is missing. */
  extra: () => Record<string, unknown> | null;
  submitLabel: string;
  onBack: () => void;
  onDone: (answer: Answer) => void;
  children: React.ReactNode;
}) {
  const { slug, lang } = house;
  const t = getBookingStrings(lang);
  const g = guestTexts(lang);
  const uid = useId();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit() {
    const found: Record<string, string> = {};
    const email = contact.email.trim();
    if (!contact.firstName.trim()) found.firstName = t.requiredFirstName;
    if (!contact.lastName.trim()) found.lastName = t.requiredLastName;
    if (!email) found.email = t.requiredEmail;
    else if (!isEmail(email)) found.email = t.invalidEmail;
    if (house.phoneVisible && house.phoneRequired && !contact.phone.trim()) found.phone = t.requiredPhone;
    setErrors(found);
    setFailed(null);
    const own = extra();
    if (!own || Object.keys(found).length > 0) {
      focusFirstProblem(form.current);
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`/api/booking/${slug}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...contact, email, phone: contact.phone.trim() || undefined, ...own, lang, reviewNotice: house.asksForReview ? REVIEW_NOTICE : undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        onDone(body as Answer);
        return;
      }
      setErrors(translateBookingFieldErrors(body, lang));
      setFailed(translateBookingError(body, lang));
    } catch {
      setFailed(g.tryAgain);
    } finally {
      setSending(false);
    }
  }

  const field = (key: keyof Contact) => ({
    id: `${uid}-${key}`,
    name: key,
    value: contact[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => onContact({ ...contact, [key]: e.target.value }),
    error: errors[key],
  });

  return (
    <form
      ref={form}
      className="space-y-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {children}
      <div className="grid grid-cols-2 gap-4">
        <Input {...field("firstName")} label={t.firstName} autoComplete="given-name" placeholder={t.namePlaceholderFirst} required />
        <Input {...field("lastName")} label={t.lastName} autoComplete="family-name" placeholder={t.namePlaceholderLast} required />
      </div>
      <Input {...field("email")} label={t.email} type="email" inputMode="email" autoComplete="email" placeholder={t.emailPlaceholder} required />
      {house.phoneVisible && (
        <Input {...field("phone")} label={house.phoneRequired ? t.phoneLabel : t.phoneOptional} required={house.phoneRequired} type="tel" inputMode="tel" autoComplete="tel" placeholder="+49 151 …" />
      )}
      <PrivacyNote
        lang={lang}
        purpose="booking"
        restaurantName={house.restaurantName}
        privacyUrl={house.privacyUrl}
        asksForReview={house.asksForReview}
      />
      {failed && (
        <p role="alert" className="text-sm text-[var(--color-error)]">{failed}</p>
      )}
      <div className="flex gap-3 pt-2">
        <Button type="button" variant="secondary" size="lg" onClick={onBack} className="px-4">
          {g.back}
        </Button>
        <Button type="submit" size="lg" disabled={sending} className="flex-1 px-4 whitespace-nowrap">
          {sending ? (
            <span className="flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              {g.sending}
            </span>
          ) : (
            submitLabel
          )}
        </Button>
      </div>
    </form>
  );
}

/** The heading of such a form and the one sentence under it. */
/** The heading of a form next to the booking form. It takes the place of another view, so it takes the focus. */
export function FormIntro({ title, text }: { title: string; text: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div>
      <h2 ref={heading} tabIndex={-1} className="font-display text-xl font-semibold text-[var(--color-on-surface)] outline-none">
        {title}
      </h2>
      <p className="mt-1 text-sm text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}
