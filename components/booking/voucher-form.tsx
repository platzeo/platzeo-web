"use client";

/** The form of the voucher page: the amount, where it goes, and with it the payment. */
import { useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { PrivacyNote } from "@/components/booking/privacy-note";
import { browserKey, forgetBrowserKey } from "@/components/booking/payment/browser-key";
import { TicketCheckout } from "@/components/booking/payment/ticket-checkout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bookingApi } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import type { BookingLang } from "@/lib/booking-errors";
import { translateBookingError } from "@/lib/booking-i18n";
import type { PaymentView } from "@/lib/payments/booking";
import { euroText, parseEuro } from "@/lib/payments/euro-input";
import { formatCents } from "@/lib/payments/guarantee";
import { cn } from "@/lib/utils";
import { MAX_MESSAGE, MAX_NAME } from "@/lib/vouchers/rules";

const TEXT = {
  de: {
    amount: "Betrag",
    other: "Anderer Betrag",
    otherLabel: (min: string, max: string) => `Betrag in Euro, ${min} bis ${max}`,
    email: "Ihre E-Mail-Adresse",
    words: "Widmung hinzufügen",
    name: "Für wen",
    message: "Ihre Worte",
    send: "An jemand anderen schicken",
    to: "E-Mail-Adresse",
    on: "Am",
    next: (amount: string) => `Weiter zur Zahlung, ${amount}`,
    wrongAmount: (min: string, max: string) => `Bitte einen Betrag von ${min} bis ${max} eingeben.`,
    wrongEmail: "Bitte eine gültige E-Mail-Adresse eingeben.",
    wrongDay: "Bitte einen Tag im nächsten Jahr wählen.",
    failed: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  },
  en: {
    amount: "Amount",
    other: "Another amount",
    otherLabel: (min: string, max: string) => `Amount in euros, ${min} to ${max}`,
    email: "Your email address",
    words: "Add a dedication",
    name: "For",
    message: "Your words",
    send: "Send it to somebody else",
    to: "Email address",
    on: "On",
    next: (amount: string) => `Continue to payment, ${amount}`,
    wrongAmount: (min: string, max: string) => `Please enter an amount from ${min} to ${max}.`,
    wrongEmail: "Please enter a valid email address.",
    wrongDay: "Please pick a day within a year.",
    failed: "That did not work. Please try again.",
  },
} as const;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MORE = "min-h-11 text-sm font-medium text-[var(--color-primary-text)] underline underline-offset-4";

export function VoucherForm({
  slug,
  lang,
  amounts,
  minCents,
  maxCents,
  today,
  lastDay,
  restaurantName,
  privacyUrl,
}: {
  slug: string;
  lang: BookingLang;
  amounts: number[];
  minCents: number;
  maxCents: number;
  today: string;
  lastDay: string;
  restaurantName: string | null;
  privacyUrl: string | null;
}) {
  const t = TEXT[lang];
  const uid = useId();
  const [chosen, setChosen] = useState<number | "other">(amounts[Math.floor((amounts.length - 1) / 2)] ?? "other");
  const [other, setOther] = useState("");
  const [email, setEmail] = useState("");
  const [words, setWords] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [send, setSend] = useState(false);
  const [to, setTo] = useState("");
  const [on, setOn] = useState(today);
  const [errors, setErrors] = useState<Partial<Record<"other" | "email" | "to" | "on", string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payment, setPayment] = useState<PaymentView | null>(null);

  // On a slow connection people choose and type before the script is there.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const early = (selector: string) => form.current?.querySelector<HTMLInputElement>(selector);
    const amount = early("[type=radio]:checked")?.value;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, takes over what is there
    if (amount) setChosen(amount === "other" ? amount : Number(amount));
    setEmail((typed) => typed || (early("[type=email]")?.value ?? ""));
    setSend((ticked) => ticked || Boolean(early("[type=checkbox]")?.checked));
  }, []);

  const [min, max] = [formatCents(minCents, lang), formatCents(maxCents, lang)];
  const cents = chosen === "other" ? parseEuro(other) : chosen;

  async function submit() {
    if (busy) return;
    const wrong: typeof errors = {};
    if (chosen === "other" && (cents === null || !(amounts.includes(cents) || (cents >= minCents && cents <= maxCents)))) wrong.other = t.wrongAmount(min, max);
    if (!EMAIL.test(email.trim())) wrong.email = t.wrongEmail;
    if (send && !EMAIL.test(to.trim())) wrong.to = t.wrongEmail;
    if (send && (on < today || on > lastDay)) wrong.on = t.wrongDay;
    setErrors(wrong);
    setProblem(null);
    const [first] = Object.keys(wrong);
    if (first) return document.getElementById(`${uid}-${first}`)?.focus();
    setBusy(true);
    try {
      const answer = await bookingApi.buyVoucher(slug, {
        value: cents!,
        email: email.trim(),
        recipientName: words ? name.trim() : "",
        message: words ? message.trim() : "",
        deliver: send ? { to: to.trim(), on } : null,
        lang,
        browserKey: browserKey(slug),
      });
      setPayment(answer.payment);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setProblem(err instanceof ApiError ? translateBookingError(err, lang) : t.failed);
    } finally {
      setBusy(false);
    }
  }

  if (payment) {
    return <TicketCheckout slug={slug} payment={payment} lang={lang} place="page" onOver={() => forgetBrowserKey(slug)} onAgain={() => setPayment(null)} />;
  }

  return (
    <form
      ref={form}
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset>
        <legend className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">{t.amount}</legend>
        <div className="grid grid-cols-3 gap-2">
          {[...amounts, "other" as const].map((value) => (
            <label
              key={value}
              className={cn(
                "flex min-h-12 cursor-pointer items-center justify-center rounded-[6px] border px-2 text-center text-base font-medium has-focus-visible:ring-2 has-focus-visible:ring-[var(--color-primary-text)]",
                value === "other" && "col-span-full",
                chosen === value ? "border-[var(--color-primary-text)] text-[var(--color-primary-text)]" : "border-[var(--color-outline-variant)] text-[var(--color-on-surface)]",
              )}
            >
              <input type="radio" name={`${uid}-amount`} className="sr-only" value={value} checked={chosen === value} onChange={() => setChosen(value)} />
              {value === "other" ? t.other : formatCents(value, lang)}
            </label>
          ))}
        </div>
        {chosen === "other" && (
          <div className="mt-4">
            <Input id={`${uid}-other`} label={t.otherLabel(min, max)} inputMode="decimal" autoFocus placeholder={euroText(minCents)} value={other} onChange={(e) => setOther(e.target.value)} error={errors.other} className="min-h-11 text-base" />
          </div>
        )}
      </fieldset>

      <Input id={`${uid}-email`} label={t.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} className="min-h-11 text-base" />

      {words ? (
        <div className="space-y-4">
          <Input id={`${uid}-name`} label={t.name} maxLength={MAX_NAME} autoFocus autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="min-h-11 text-base" />
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-message`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">{t.message}</label>
            <textarea
              id={`${uid}-message`}
              rows={3}
              maxLength={MAX_MESSAGE}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full text-base bg-transparent border border-[var(--color-outline-variant)] rounded-md p-2 text-[var(--color-on-surface)] focus:outline-none focus:border-[var(--color-primary-text)]"
            />
          </div>
        </div>
      ) : (
        <button type="button" className={MORE} onClick={() => setWords(true)}>{t.words}</button>
      )}

      <div className="space-y-4">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[var(--color-primary)]" checked={send} onChange={(e) => setSend(e.target.checked)} />
          {t.send}
        </label>
        {send && (
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
            <Input id={`${uid}-to`} label={t.to} type="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} error={errors.to} className="min-h-11 text-base" />
            <Input id={`${uid}-on`} label={t.on} type="date" min={today} max={lastDay} value={on} onChange={(e) => setOn(e.target.value)} error={errors.on} className="min-h-11 text-base" />
          </div>
        )}
      </div>

      {problem && <p role="alert" className="text-sm text-[var(--color-error)]">{problem}</p>}
      <Button type="submit" size="lg" className="w-full h-auto min-h-12 py-2" disabled={busy}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {cents ? t.next(formatCents(cents, lang)) : t.next("…")}
      </Button>
      <PrivacyNote lang={lang} purpose="voucher" restaurantName={restaurantName} privacyUrl={privacyUrl} />
    </form>
  );
}
