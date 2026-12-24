"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthButton, AuthField, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { GoogleButton, OrDivider } from "@/components/marketing/google-button";
import { TRIAL_DAYS } from "@/lib/billing/plans";
import { loginSchema, zodFieldErrors } from "@/lib/validations";
import { isAboveRestaurantRole } from "@/lib/permissions/roles";
import { safeClientCallback, signInWaitText } from "@/lib/sign-in-client";
import { SecondStep } from "./second-step";

/** What the login page says about `?error=` (Auth.js and our own codes). */
function pageError(code: string | null): string {
  if (!code) return "";
  if (code === "GoogleUnverified") return "Google hat die E-Mail-Adresse dieses Kontos nicht bestätigt.";
  if (code === "CredentialsSignin") return "";
  return "Die Anmeldung hat nicht geklappt. Bitte versuchen Sie es erneut.";
}

export function LoginForm({ google }: { google: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  // Invitation, activation and signup pages link here with the address.
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "code">("password");
  // The first step is done and the account has a two-factor login. Kept in
  // the address: a phone that drops the tab while the person looks the code
  // up in the app reloads this page, and Back leads to the form again. The
  // challenge itself is in a cookie. Google, a new password and an
  // activation link lead here with the same ?step=code.
  const secondStep = searchParams.get("step") === "code";
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState(() => pageError(searchParams.get("error")));
  const [confirmByMail, setConfirmByMail] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  // True while the form signs in: the submit handler leads on from there, and
  // the effect below must not start a second navigation that aborts the
  // first (AO2-11).
  const submitting = useRef(secondStep);

  // If already authenticated and there's a callbackUrl, redirect immediately
  useEffect(() => {
    if (submitting.current) return;
    if (status === "authenticated" && session) {
      const callbackUrl = safeClientCallback(searchParams.get("callbackUrl"));
      if (callbackUrl) {
        window.location.href = callbackUrl;
      } else {
        const role = session.user?.role;
        if (isAboveRestaurantRole(role)) {
          // /platform decides: the overview, or the one restaurant of an
          // organisation owner who has just that one.
          router.push("/platform");
        } else {
          router.push("/admin/dashboard");
        }
      }
    }
  }, [status, session, searchParams, router]);

  function validateField(field: string, value: string) {
    const testData = { email, password, [field]: value };
    const result = loginSchema.safeParse(testData);
    if (result.success) {
      setFieldErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const err = result.error.issues.find((i) => i.path[0] === field);
      if (err) {
        setFieldErrors((e) => ({ ...e, [field]: err.message }));
      } else {
        setFieldErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  /** After a sign-in that worked: the target of the link, or the account's start page. */
  async function leadOn() {
    const callbackUrl = safeClientCallback(searchParams.get("callbackUrl"));
    if (callbackUrl) {
      window.location.href = callbackUrl;
      return;
    }
    const res = await fetch("/api/auth/session");
    const fresh = await res.json();
    router.push(isAboveRestaurantRole(fresh?.user?.role) ? "/platform" : "/admin/dashboard");
  }

  function askSecondStep() {
    setPassword("");
    setCode("");
    setLoading(false);
    window.history.pushState(null, "", loginAddress(true));
  }

  /** This page with the target of the link, with or without the second step. */
  function loginAddress(withStep: boolean): string {
    const query = new URLSearchParams();
    if (withStep) query.set("step", "code");
    const target = searchParams.get("callbackUrl");
    if (target) query.set("callbackUrl", target);
    return `/login${query.size > 0 ? `?${query}` : ""}`;
  }

  /** From the second step to the form of the first. */
  function startAgain(message = "") {
    submitting.current = false;
    switchMode("password");
    setError(message);
    window.history.replaceState(null, "", loginAddress(false));
  }

  async function handlePassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setConfirmByMail(false);

    const validation = loginSchema.safeParse({ email, password });
    if (!validation.success) {
      setFieldErrors(zodFieldErrors(validation.error));
      return;
    }
    setFieldErrors({});
    setLoading(true);
    submitting.current = true;

    const result = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });

    if (result?.code === "second_step") {
      askSecondStep();
      return;
    }

    if (result?.code === "confirm_by_mail") {
      // The account's login ceiling is reached and this network is new for
      // the account (lib/api-rate-limit.ts, loginAttemptLimit). The server
      // answers like this for a right and a wrong password alike, so the
      // sentence has to hold for both.
      setConfirmByMail(true);
      setLoading(false);
      submitting.current = false;
      return;
    }

    if (result?.error) {
      // Refused by the rate limit (lib/auth.ts), whatever the password was:
      // say so, or the person keeps retyping a password that is right.
      setError(signInWaitText(result.code) ?? "Ungültige E-Mail oder Passwort.");
      setLoading(false);
      submitting.current = false;
      return;
    }

    await leadOn();
  }

  async function requestCode() {
    setError("");
    const validation = loginSchema.shape.email.safeParse(email);
    if (!validation.success) {
      setFieldErrors({ email: validation.error.issues[0].message });
      return;
    }
    setFieldErrors({});
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? "Der Code konnte nicht gesendet werden. Bitte versuchen Sie es erneut.");
        return;
      }
      setCodeSent(true);
      setCode("");
    } catch {
      setError("Der Code konnte nicht gesendet werden. Bitte prüfen Sie Ihre Internetverbindung.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCode(e: React.FormEvent) {
    e.preventDefault();
    if (!codeSent) {
      await requestCode();
      return;
    }
    setError("");
    const digits = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(digits)) {
      setFieldErrors({ code: "Der Code hat sechs Ziffern." });
      return;
    }
    setFieldErrors({});
    setLoading(true);
    submitting.current = true;
    const result = await signIn("email-code", { email, code: digits, redirect: false });
    if (result?.code === "second_step") {
      askSecondStep();
      return;
    }
    if (result?.error) {
      setError(signInWaitText(result.code) ?? "Der Code stimmt nicht oder ist abgelaufen.");
      setLoading(false);
      submitting.current = false;
      return;
    }
    await leadOn();
  }

  function switchMode(next: "password" | "code") {
    setMode(next);
    setError("");
    setConfirmByMail(false);
    setFieldErrors({});
    setCodeSent(false);
    setCode("");
  }

  if (secondStep) {
    return (
      <AuthShell title="Anmeldung bestätigen">
        <SecondStep
          onDone={leadOn}
          onExpired={() => startAgain("Die Anmeldung hat zu lange gedauert. Bitte melden Sie sich noch einmal an.")}
          onRestart={() => startAgain()}
        />
      </AuthShell>
    );
  }

  const emailField = (
    <AuthField
      label="E-Mail"
      type="email"
      value={email}
      onChange={(e) => {
        setEmail(e.target.value);
        if (codeSent) setCodeSent(false);
      }}
      onBlur={(e) => validateField("email", e.target.value)}
      placeholder="name@ihr-restaurant.de"
      autoComplete="email"
      error={fieldErrors.email}
    />
  );

  return (
    <AuthShell title="Anmelden">
      {google && (
        <>
          <GoogleButton target={searchParams.get("callbackUrl")} />
          <OrDivider />
        </>
      )}

      {mode === "password" ? (
        <form onSubmit={handlePassword} noValidate className="space-y-6">
          {emailField}
          <AuthField
            label="Passwort"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={(e) => validateField("password", e.target.value)}
            autoComplete="current-password"
            error={fieldErrors.password}
          />

          {error && <AuthMessage>{error}</AuthMessage>}
          {confirmByMail && (
            <AuthMessage tone="info">
              Für dieses Konto gab es sehr viele Anmeldeversuche. Wenn Ihr Passwort stimmt, haben wir Ihnen
              eine E-Mail mit einem Bestätigungs-Link gesendet. Öffnen Sie ihn und melden Sie sich danach hier
              noch einmal an. Der Link ist 30 Minuten gültig.
            </AuthMessage>
          )}

          <AuthButton type="submit" disabled={loading}>
            {loading ? "Anmelden..." : "Anmelden"}
          </AuthButton>
        </form>
      ) : (
        <form onSubmit={handleCode} noValidate className="space-y-6">
          {emailField}
          {codeSent && (
            <>
              <p className="leading-relaxed">
                Wenn es zu dieser Adresse ein Konto gibt, ist ein sechsstelliger Code unterwegs. Er ist 10 Minuten
                gültig.
              </p>
              <AuthField
                label="Code aus der E-Mail"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                autoFocus
                error={fieldErrors.code}
              />
            </>
          )}

          {error && <AuthMessage>{error}</AuthMessage>}

          <AuthButton type="submit" disabled={loading}>
            {codeSent ? (loading ? "Anmelden..." : "Anmelden") : loading ? "Wird gesendet …" : "Code senden"}
          </AuthButton>
          {codeSent && (
            <button
              type="button"
              disabled={loading}
              onClick={requestCode}
              className={`${authLinkClass} cursor-pointer disabled:opacity-50`}
            >
              Neuen Code senden
            </button>
          )}
        </form>
      )}

      <div className="mt-6 flex flex-col items-start">
        {mode === "password" ? (
          <button type="button" onClick={() => switchMode("code")} className={`${authLinkClass} cursor-pointer`}>
            Ohne Passwort: Code per E-Mail
          </button>
        ) : (
          <button type="button" onClick={() => switchMode("password")} className={`${authLinkClass} cursor-pointer`}>
            Mit Passwort anmelden
          </button>
        )}
        <Link href="/forgot-password" className={authLinkClass}>
          Passwort vergessen?
        </Link>
        <Link href="/signup" className={authLinkClass}>
          Noch kein Konto? {TRIAL_DAYS} Tage kostenlos testen
        </Link>
      </div>
    </AuthShell>
  );
}
