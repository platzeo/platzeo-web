"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  GUEST_PASSWORD_MAX,
  GUEST_PASSWORD_MIN,
  guestResetStrings,
  type GuestAccountLang,
} from "@/lib/guest-account-texts";
import { MyField } from "../_components/field";

type FieldErrors = { current?: string; password?: string; repeat?: string };

/**
 * The password of the guest account in the settings.
 *
 * An account with a password changes it here: the current one, the new one
 * twice (POST /api/my/account/password). An account that signs in by link
 * only has no current password to ask for; it gets the mail of the reset
 * flow and sets its first password on the page behind that link.
 */
export function PasswordSection({
  lang,
  email,
  hasPassword,
}: {
  lang: GuestAccountLang;
  email: string;
  hasPassword: boolean;
}) {
  const t = guestResetStrings(lang);
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [linkSent, setLinkSent] = useState(false);

  function edit(set: (value: string) => void, field: keyof FieldErrors) {
    return (value: string) => {
      set(value);
      setFieldErrors((e) => ({ ...e, [field]: undefined }));
      setError(null);
      setDone(false);
    };
  }

  function tooMany(res: Response, data: { retryAfter?: number } | null) {
    const seconds = Number(data?.retryAfter ?? res.headers.get("Retry-After") ?? 60);
    return t.errTooMany(Math.max(1, Math.ceil(seconds / 60)));
  }

  async function change(e: React.FormEvent) {
    e.preventDefault();
    const errors: FieldErrors = {};
    if (!current) errors.current = t.errCurrentMissing;
    if (password.length < GUEST_PASSWORD_MIN) errors.password = t.errPasswordShort;
    else if (password.length > GUEST_PASSWORD_MAX) errors.password = t.errPasswordLong;
    else if (current && password === current) errors.password = t.errPasswordSame;
    if (!errors.password && password !== repeat) errors.repeat = t.errPasswordMismatch;
    setFieldErrors(errors);
    setError(null);
    setDone(false);
    if (errors.current || errors.password || errors.repeat) return;

    setBusy(true);
    try {
      const res = await fetch("/api/my/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: password }),
      });
      if (res.ok) {
        setCurrent("");
        setPassword("");
        setRepeat("");
        setDone(true);
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        field?: string;
        retryAfter?: number;
      } | null;
      if (res.status === 401) {
        // The session ended meanwhile (signed out or changed elsewhere): a full
        // load, so nothing of the signed-in pages stays in the browser.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/my/login?next=/my/settings");
      } else if (res.status === 429) {
        setError(tooMany(res, data));
      } else if (data?.error === "wrong_password") {
        setFieldErrors({ current: t.errCurrentWrong });
      } else if (data?.error === "password_unchanged") {
        setFieldErrors({ password: t.errPasswordSame });
      } else if (data?.error === "validation") {
        setFieldErrors(
          data.field === "currentPassword" ? { current: t.errCurrentMissing } : { password: t.errPasswordShort },
        );
      } else if (data?.error === "no_password") {
        // The password is gone meanwhile: show the way to set one.
        router.refresh();
      } else {
        setError(t.errGeneric);
      }
    } catch {
      setError(t.errGeneric);
    } finally {
      setBusy(false);
    }
  }

  async function sendLink() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/my/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) setError(tooMany(res, await res.json().catch(() => null)));
      else if (!res.ok) setError(t.errGeneric);
      else setLinkSent(true);
    } catch {
      setError(t.errGeneric);
    } finally {
      setBusy(false);
    }
  }

  if (!hasPassword) {
    return (
      <section id="password" className="mt-12 scroll-mt-20" data-testid="my-password">
        <h2 className="font-semibold">{t.setTitle}</h2>
        {linkSent ? (
          <p role="status" className="text-sm mt-1 break-words">
            {t.setSent(email)}
          </p>
        ) : (
          <>
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-3">{t.setBody}</p>
            <Button type="button" variant="secondary" size="lg" onClick={sendLink} disabled={busy}>
              {busy ? t.pleaseWait : t.send}
            </Button>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-[var(--color-error)] mt-3">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section id="password" className="mt-12 scroll-mt-20" data-testid="my-password">
      <h2 className="font-semibold">{t.changeTitle}</h2>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-4">{t.changeIntro}</p>
      <form onSubmit={change} className="space-y-5" noValidate>
        {/* For password managers: which account the passwords below belong to. */}
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <MyField
          label={t.currentPassword}
          type="password"
          value={current}
          onChange={edit(setCurrent, "current")}
          autoComplete="current-password"
          maxLength={GUEST_PASSWORD_MAX}
          error={fieldErrors.current}
        />
        <MyField
          label={t.newPassword}
          type="password"
          value={password}
          onChange={edit(setPassword, "password")}
          placeholder={t.newPasswordPlaceholder}
          autoComplete="new-password"
          error={fieldErrors.password}
        />
        <MyField
          label={t.repeatNewPassword}
          type="password"
          value={repeat}
          onChange={edit(setRepeat, "repeat")}
          autoComplete="new-password"
          error={fieldErrors.repeat}
        />

        {error && (
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm text-[var(--color-primary)] font-medium">
            {t.changeDone}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? t.saving : t.changeSave}
          </Button>
          <Link href="/my/forgot-password" className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] underline">
            {t.forgotLink}
          </Link>
        </div>
      </form>
    </section>
  );
}
