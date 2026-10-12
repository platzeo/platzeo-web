"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { guestResetStrings, type GuestAccountLang } from "@/lib/guest-account-texts";
import { ResetField } from "../forgot-password/_field";

export function ResetPasswordForm({
  lang,
  token,
  first = false,
}: {
  lang: GuestAccountLang;
  token: string | null;
  /** The account has no password yet: this sets its first one. */
  first?: boolean;
}) {
  const t = guestResetStrings(lang);
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; repeat?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState<"form" | "invalid" | "done">(token ? "form" : "invalid");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errors: { password?: string; repeat?: string } = {};
    if (password.length < 8) errors.password = t.errPasswordShort;
    else if (password.length > 200) errors.password = t.errPasswordLong;
    if (!errors.password && password !== repeat) errors.repeat = t.errPasswordMismatch;
    setFieldErrors(errors);
    if (errors.password || errors.repeat) return;

    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The page asks for no referrer (its address carries the token), and
        // a browser then sends `Origin: null` with a POST. The API refuses
        // that (lib/guest-origin.ts), so this one request names the origin,
        // and nothing more than the origin.
        referrerPolicy: "strict-origin",
        body: JSON.stringify({ token, password }),
      });
      if (res.ok) {
        setState("done");
        // Full reload so the header and the pages read the new session.
        window.setTimeout(() => {
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = "/my";
        }, 2000);
        return;
      }
      const data = await res.json().catch(() => null);
      if (res.status === 429) {
        const seconds = Number(data?.retryAfter ?? res.headers.get("Retry-After") ?? 60);
        setError(t.errTooMany(Math.max(1, Math.ceil(seconds / 60))));
      } else if (data?.error === "invalid_token") {
        setState("invalid");
      } else if (data?.error === "validation_failed") {
        setFieldErrors({ password: t.errPasswordShort });
      } else {
        setError(t.errGeneric);
      }
    } catch {
      setError(t.errGeneric);
    } finally {
      setLoading(false);
    }
  }

  if (state === "invalid") {
    return (
      <div lang={t.lang} className="max-w-sm mx-auto px-4 py-12 space-y-3" role="alert">
        <h1 className="text-2xl font-display font-semibold">{t.linkInvalidTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">{t.linkInvalidBody}</p>
        <p className="text-sm pt-2">
          <Link href="/my/forgot-password" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.requestNewLink}
          </Link>
        </p>
        <p className="text-sm">
          <Link href="/my/login" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.backToLogin}
          </Link>
        </p>
      </div>
    );
  }

  if (state === "done") {
    return (
      <div lang={t.lang} className="max-w-sm mx-auto px-4 py-12 space-y-3" role="status">
        <h1 className="text-2xl font-display font-semibold">{first ? t.firstDoneTitle : t.doneTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
          {first ? t.firstDoneBody : t.doneBody}
        </p>
        <p className="text-sm pt-2">
          {/* A plain link: the page has to load anew to see the session. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/my" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
            {t.toAccount}
          </a>
        </p>
      </div>
    );
  }

  return (
    <div lang={t.lang} className="max-w-sm mx-auto px-4 py-12">
      <h1 className="text-2xl font-display font-semibold">{first ? t.setTitle : t.resetTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-8 leading-relaxed">{t.resetIntro}</p>

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <ResetField
          label={first ? t.firstPassword : t.newPassword}
          type="password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            setFieldErrors({});
          }}
          placeholder={t.newPasswordPlaceholder}
          autoComplete="new-password"
          error={fieldErrors.password}
        />
        <ResetField
          label={t.repeatPassword}
          type="password"
          value={repeat}
          onChange={(v) => {
            setRepeat(v);
            setFieldErrors({});
          }}
          autoComplete="new-password"
          error={fieldErrors.repeat}
        />
        {error && (
          <p className="text-sm text-[var(--color-error)]" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? t.saving : t.save}
        </Button>
      </form>
    </div>
  );
}
