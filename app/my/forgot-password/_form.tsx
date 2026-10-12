"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { guestResetStrings, type GuestAccountLang } from "@/lib/guest-account-texts";
import { ResetField } from "./_field";

export function ForgotPasswordForm({ lang }: { lang: GuestAccountLang }) {
  const t = guestResetStrings(lang);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) {
      setError(t.errEmail);
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      if (res.status === 429) {
        const data = await res.json().catch(() => null);
        const seconds = Number(data?.retryAfter ?? res.headers.get("Retry-After") ?? 60);
        setError(t.errTooMany(Math.max(1, Math.ceil(seconds / 60))));
        return;
      }
      if (!res.ok) {
        setError(t.errGeneric);
        return;
      }
      setSentTo(address);
    } catch {
      setError(t.errGeneric);
    } finally {
      setLoading(false);
    }
  }

  if (sentTo) {
    return (
      <div lang={t.lang} className="max-w-sm mx-auto px-4 py-12 space-y-3" role="status">
        <h1 className="text-2xl font-display font-semibold">{t.sentTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed break-words">
          {t.sentBody(sentTo)}
        </p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.sentValidity}</p>
        <p className="text-sm pt-2">
          <Link href="/my/login" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.backToLogin}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div lang={t.lang} className="max-w-sm mx-auto px-4 py-12">
      <h1 className="text-2xl font-display font-semibold">{t.forgotTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-8 leading-relaxed">{t.forgotIntro}</p>

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <ResetField
          label={t.email}
          type="email"
          inputMode="email"
          value={email}
          onChange={(v) => {
            setEmail(v);
            setError(null);
          }}
          placeholder={t.emailPlaceholder}
          autoComplete="email"
          error={error}
        />
        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? t.pleaseWait : t.send}
        </Button>
      </form>

      <p className="mt-8 text-sm">
        <Link href="/my/login" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
          {t.backToLogin}
        </Link>
      </p>
    </div>
  );
}
