"use client";

/** "Vertrag widerrufen" for a voucher (§ 356a BGB): what the law asks for, then "Widerruf bestätigen". */
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bookingApi } from "@/lib/api-booking";
import { ApiError } from "@/lib/api-request";
import { translateBookingError } from "@/lib/booking-i18n";
import { dateStrInTz, timeStrInTz } from "@/lib/dates";
import type { PaymentLang } from "@/lib/payments/guarantee";
import { withdrawalFunction } from "@/lib/vouchers/legal";
import { formatValidUntil } from "@/lib/vouchers/rules";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function WithdrawalForm({ slug, lang }: { slug: string; lang: PaymentLang }) {
  const t = withdrawalFunction(lang);
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState({ name: "", contract: "", email: "" });
  const [errors, setErrors] = useState<Partial<typeof values>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [received, setReceived] = useState<{ receivedAt: string; mailed: boolean } | null>(null);

  async function submit() {
    if (busy) return;
    const wrong: typeof errors = {};
    if (!values.name.trim()) wrong.name = t.missing;
    if (!values.contract.trim()) wrong.contract = t.missing;
    if (!EMAIL.test(values.email.trim())) wrong.email = t.wrongEmail;
    setErrors(wrong);
    setProblem(null);
    const [first] = Object.keys(wrong);
    if (first) return document.getElementById(`${uid}-${first}`)?.focus();
    setBusy(true);
    try {
      setReceived(await bookingApi.withdrawVoucher(slug, { ...values, lang }));
    } catch (err) {
      setProblem(err instanceof ApiError ? translateBookingError(err, lang) : t.failed);
    } finally {
      setBusy(false);
    }
  }

  if (received) {
    const at = new Date(received.receivedAt);
    const day = formatValidUntil(dateStrInTz(at), lang);
    return (
      <div role="status" className="space-y-1">
        <p className="font-semibold">{t.done(lang === "en" ? `${day} at ${timeStrInTz(at)}` : `${day} um ${timeStrInTz(at)} Uhr`)}</p>
        <p>{received.mailed ? t.mailComes : t.noMail}</p>
        {!received.mailed && (
          <div className="pt-3 [overflow-wrap:anywhere]">
            {[t.declaration, values.name, values.contract, values.email].map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
      </div>
    );
  }
  if (!open) {
    return (
      <Button size="lg" onClick={() => setOpen(true)}>
        {t.start}
      </Button>
    );
  }
  const field = (name: keyof typeof values) => ({
    id: `${uid}-${name}`,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
    error: errors[name],
    className: "min-h-11 text-base",
  });
  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p>{t.declaration}</p>
      <Input label={t.name} autoComplete="name" autoFocus maxLength={100} {...field("name")} />
      <Input label={t.contract} placeholder={t.contractHint} autoComplete="off" maxLength={200} {...field("contract")} />
      <Input label={t.email} type="email" autoComplete="email" maxLength={254} {...field("email")} />
      {problem && <p role="alert" className="text-sm text-[var(--color-error)]">{problem}</p>}
      <Button type="submit" size="lg" disabled={busy}>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {t.confirm}
      </Button>
    </form>
  );
}
