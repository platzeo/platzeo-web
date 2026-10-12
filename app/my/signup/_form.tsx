"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { MyField, looksLikeEmail } from "../_components/field";

interface Form {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
}

export function SignupForm({ lang }: { lang: GuestLang }) {
  const s = getLoyaltyStrings(lang);
  const t = s.my;
  const searchParams = useSearchParams();
  // Guest pages only: an outside URL in ?next= must not become the redirect.
  const next =
    safeRedirectTarget(searchParams.get("next"), "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";

  const [form, setForm] = useState<Form>({ firstName: "", lastName: "", email: "", phone: "", password: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [sentTo, setSentTo] = useState<string | null>(null);

  function setField<K extends keyof Form>(k: K, v: Form[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const local: Partial<Record<keyof Form, string>> = {};
    if (!form.firstName.trim()) local.firstName = s.errFirstName;
    if (!form.lastName.trim()) local.lastName = s.errLastName;
    if (!looksLikeEmail(form.email)) local.email = s.errEmail;
    if (form.password && form.password.length < 8) local.password = t.signupPasswordShort;
    setErrors(local);
    if (Object.keys(local).length > 0) return;

    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          password: form.password || undefined,
        }),
      });
      if (!res.ok) {
        setError(res.status === 429 ? t.tooManyAttempts : t.signupFailed);
        return;
      }
      // No session yet: the address has to be confirmed through the mail.
      setSentTo(form.email.trim());
    } catch {
      setError(s.errConnection);
    } finally {
      setLoading(false);
    }
  }

  const loginHref = `/my/login${next !== "/my" ? `?next=${encodeURIComponent(next)}` : ""}`;

  if (sentTo) {
    return (
      <div className="max-w-sm mx-auto px-4 py-12 space-y-3" role="status" data-testid="my-signup-sent">
        <h1 className="text-2xl font-display font-semibold">{t.checkMailTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed break-words">
          {t.checkMailBody(sentTo)}
        </p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.checkMailHint}</p>
        <p className="text-sm">
          <Link href={loginHref} className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.login}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-12">
      <h1 className="text-2xl font-display font-semibold">{t.signupTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-8">{t.signupSubtitle}</p>

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-4">
          <MyField
            label={s.firstName}
            value={form.firstName}
            onChange={(v) => setField("firstName", v)}
            autoComplete="given-name"
            maxLength={100}
            error={errors.firstName}
          />
          <MyField
            label={s.lastName}
            value={form.lastName}
            onChange={(v) => setField("lastName", v)}
            autoComplete="family-name"
            maxLength={100}
            error={errors.lastName}
          />
        </div>
        <MyField
          label={s.email}
          type="email"
          inputMode="email"
          value={form.email}
          onChange={(v) => setField("email", v)}
          autoComplete="email"
          maxLength={255}
          error={errors.email}
        />
        <MyField
          label={s.phoneOptional}
          type="tel"
          value={form.phone}
          onChange={(v) => setField("phone", v)}
          autoComplete="tel"
          maxLength={50}
        />
        <MyField
          label={t.passwordOptional}
          type="password"
          value={form.password}
          onChange={(v) => setField("password", v)}
          placeholder={t.passwordPlaceholder}
          autoComplete="new-password"
          error={errors.password}
          hint={t.passwordHint}
        />

        {error && (
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? t.signupSubmitting : t.signupSubmit}
        </Button>
      </form>

      <p className="mt-8 text-sm text-[var(--color-on-surface-variant)]">
        {t.haveAccount}{" "}
        <Link href={loginHref} className="text-[var(--color-primary)] underline">
          {t.login}
        </Link>
      </p>
    </div>
  );
}
