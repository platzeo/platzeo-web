"use client";

import { useState } from "react";
import { guestTexts } from "@/components/booking/guest-texts";
import { useStepFocus } from "@/components/booking/use-step-focus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getBookingStrings, translateBookingError, translateBookingFieldErrors, type BookingLang } from "@/lib/booking-i18n";
import { isEmail } from "@/lib/guest-email";

const TEXTS = {
  de: {
    title: "Reservierung ändern oder absagen",
    intro: "Wir schicken Ihnen die Links zu allem, was Sie hier noch vorhaben.",
    send: "Links per E-Mail erhalten",
    doneTitle: "Bitte sehen Sie in Ihr Postfach",
    done: (email: string) => `Gibt es zu ${email} eine Reservierung, ist die E-Mail gleich da.`,
  },
  en: {
    title: "Change or cancel a reservation",
    intro: "We will send you the links to everything you have booked here.",
    send: "Get the links by e-mail",
    doneTitle: "Please check your inbox",
    done: (email: string) => `If there is a reservation for ${email}, the e-mail will be there in a moment.`,
  },
} as const;

/** A guest without the mail asks for the links again. The answer never says whether the address is known. */
export function LostLink({ slug, lang }: { slug: string; lang: BookingLang }) {
  const s = TEXTS[lang];
  const t = getBookingStrings(lang);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const focus = useStepFocus<HTMLHeadingElement>(sentTo ? "done" : "ask");

  async function submit() {
    const address = email.trim();
    if (!isEmail(address)) return setError(address ? t.invalidEmail : t.requiredEmail);
    setError(null);
    setFailed(null);
    setSending(true);
    try {
      const res = await fetch(`/api/booking/${slug}/links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, lang }),
      });
      if (res.ok) return setSentTo(address);
      const body = await res.json().catch(() => ({}));
      const field = translateBookingFieldErrors(body, lang).email;
      if (field) setError(field);
      else setFailed(translateBookingError(body, lang));
    } catch {
      setFailed(guestTexts(lang).tryAgain);
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <h2 ref={focus} tabIndex={-1} className="font-display text-xl font-semibold text-[var(--color-on-surface)] outline-none">
        {sentTo ? s.doneTitle : s.title}
      </h2>
      <p className="mt-1 text-sm text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">{sentTo ? s.done(sentTo) : s.intro}</p>
      {!sentTo && (
        <form
          noValidate
          className="mt-6 space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input
            id="lost-link-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            label={t.email}
            placeholder={t.emailPlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error ?? undefined}
            required
          />
          {failed && <p role="alert" className="text-sm text-[var(--color-error)]">{failed}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={sending}>
            {sending ? guestTexts(lang).sending : s.send}
          </Button>
        </form>
      )}
    </div>
  );
}
