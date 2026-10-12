"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { guestResetStrings } from "@/lib/guest-account-texts";
import { safeRedirectTarget } from "@/lib/safe-redirect";
import { MyField, looksLikeEmail } from "../_components/field";

/**
 * Shown when the login was held up because the account had a great many
 * attempts and this network is new for it (/api/my/auth/login answers
 * `confirm_by_mail` for a right and a wrong password alike, so the sentence
 * has to hold for both).
 */
const CONFIRM_BY_MAIL: Record<GuestLang, string> = {
  de: "Für dieses Konto gab es sehr viele Anmeldeversuche. Wenn Ihr Passwort stimmt, haben wir Ihnen einen Anmeldelink per E-Mail gesendet.",
  en: "There have been a great many sign-in attempts for this account. If your password is correct, we have sent you a sign-in link by e-mail.",
};

/**
 * "Link senden" was refused (429). The wait is the one the server names: up
 * to an hour, so "in a few minutes" would send the guest back too early.
 */
function linkRefused(lang: GuestLang, retryAfterSeconds: number | null): string {
  const minutes = retryAfterSeconds && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds / 60) : null;
  if (lang === "en") {
    const wait = minutes === null ? "later" : minutes === 1 ? "in 1 minute" : `in ${minutes} minutes`;
    return `Too many sign-in links have been requested. Please try again ${wait}, or sign in with your password.`;
  }
  const wait = minutes === null ? "später" : minutes === 1 ? "in 1 Minute" : `in ${minutes} Minuten`;
  return `Es wurden zu viele Anmeldelinks angefordert. Bitte versuchen Sie es ${wait} erneut oder melden Sie sich mit Ihrem Passwort an.`;
}

export function LoginForm({ lang }: { lang: GuestLang }) {
  const s = getLoyaltyStrings(lang);
  const t = s.my;
  const searchParams = useSearchParams();
  // Guest pages only: an outside URL in ?next= must not become the redirect.
  // Paths only, so any origin does for resolving; this also renders the same
  // on the server and in the browser.
  const next =
    safeRedirectTarget(searchParams.get("next"), "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";

  const [step, setStep] = useState<"email" | "method">("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState<"link" | "password" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What went wrong with "Link senden"; shown next to that button, not under
  // the password field of the other way in.
  const [linkError, setLinkError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);
  const [confirmByMail, setConfirmByMail] = useState(false);

  function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!looksLikeEmail(email)) {
      setError(s.errEmail);
      return;
    }
    setError(null);
    setStep("method");
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    setLinkError(null);
    setConfirmByMail(false);
    setLoading("password");
    try {
      const res = await fetch("/api/my/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.error === "confirm_by_mail") {
          setConfirmByMail(true);
          setLoading(null);
          return;
        }
        setError(
          res.status === 429
            ? t.tooManyAttempts
            : data?.error === "email_not_verified"
              ? t.notVerified
              : t.wrongLogin,
        );
        setLoading(null);
        return;
      }
      // A full load, not router.push: the header, the bottom bar and the
      // language come from the layout, which a client navigation inside /my
      // keeps as it was rendered for the signed-out visitor.
      window.location.assign(next);
    } catch {
      setError(s.errConnection);
      setLoading(null);
    }
  }

  async function handleMagicLink() {
    setError(null);
    setLinkError(null);
    setLoading("link");
    try {
      const res = await fetch("/api/my/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      // Never "sent" when no mail went out.
      if (res.status === 429) {
        const data = await res.json().catch(() => null);
        const seconds = Number(data?.retryAfter ?? res.headers.get("Retry-After"));
        setLinkError(linkRefused(lang, Number.isFinite(seconds) ? seconds : null));
      } else if (!res.ok) setLinkError(s.errConnection);
      else setMagicSent(true);
    } catch {
      setLinkError(s.errConnection);
    } finally {
      setLoading(null);
    }
  }

  if (magicSent) {
    return (
      <div className="max-w-sm mx-auto px-4 py-12 space-y-3" role="status">
        <h1 className="text-2xl font-display font-semibold">{t.mailSentTitle}</h1>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed break-words">
          {t.mailSentBody(email.trim())}
        </p>
        <p className="text-sm text-[var(--color-on-surface-variant)]">{t.mailSentValidity}</p>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-12">
      {searchParams.get("deleted") === "1" && (
        <p role="status" className="text-sm font-medium mb-6" data-testid="my-account-deleted">
          {t.deletedNotice}
        </p>
      )}
      <h1 className="text-2xl font-display font-semibold">{t.loginTitle}</h1>
      <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-8">{t.loginSubtitle}</p>

      {step === "email" && (
        <form onSubmit={handleEmailSubmit} className="space-y-5" noValidate>
          <MyField
            label={s.email}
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
          <Button type="submit" size="lg" className="w-full">
            {t.next}
          </Button>
        </form>
      )}

      {step === "method" && (
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => {
              setStep("email");
              setError(null);
              setLinkError(null);
              setPassword("");
            }}
            className="flex items-center gap-1.5 min-h-11 text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] transition-colors break-all text-left"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            {email.trim()}
          </button>

          <div>
            <h2 className="font-semibold">{t.linkTitle}</h2>
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-1 mb-3">{t.linkBody}</p>
            <Button type="button" size="lg" className="w-full" disabled={loading !== null} onClick={handleMagicLink}>
              {loading === "link" ? t.pleaseWait : t.linkSend}
            </Button>
            {linkError && (
              <p role="alert" className="mt-2 text-sm leading-relaxed text-[var(--color-error)]" data-testid="my-login-link-error">
                {linkError}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3" aria-hidden>
            <div className="flex-1 h-px bg-[var(--color-surface-container-high)]" />
            <span className="text-sm text-[var(--color-on-surface-variant)]">{t.or}</span>
            <div className="flex-1 h-px bg-[var(--color-surface-container-high)]" />
          </div>

          <form onSubmit={handlePasswordLogin} className="space-y-3" noValidate>
            <h2 className="font-semibold">{t.passwordTitle}</h2>
            <p className="text-sm text-[var(--color-on-surface-variant)]">{t.passwordBody}</p>
            <MyField
              label={t.password}
              type="password"
              value={password}
              onChange={(v) => {
                setPassword(v);
                setError(null);
              }}
              autoComplete="current-password"
              error={error}
            />
            {confirmByMail && (
              <p role="status" className="text-sm leading-relaxed" data-testid="my-login-confirm-by-mail">
                {CONFIRM_BY_MAIL[lang]} {t.mailSentValidity}
              </p>
            )}
            <Button
              type="submit"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={loading !== null || !password}
            >
              {loading === "password" ? t.pleaseWait : t.login}
            </Button>
            <p className="text-sm">
              <Link href="/my/forgot-password" className="inline-flex items-center pointer-coarse:min-h-11 text-[var(--color-primary)] underline">
                {guestResetStrings(lang).forgotLink}
              </Link>
            </p>
          </form>
        </div>
      )}

      <p className="mt-8 text-sm text-[var(--color-on-surface-variant)]">
        {t.noAccountYet}{" "}
        <Link
          href={`/my/signup${next !== "/my" ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-[var(--color-primary)] underline"
        >
          {t.register}
        </Link>
      </p>
    </div>
  );
}
