"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthButton, AuthField, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { TRIAL_DAYS } from "@/lib/billing/plans";
import { loginSchema, zodFieldErrors } from "@/lib/validations";
import { isAboveRestaurantRole } from "@/lib/permissions/roles";
import { safeRedirectTarget } from "@/lib/safe-redirect";

// Where to go after login. Only our own site: see lib/safe-redirect.ts for
// why this parses the value instead of looking at the raw string.
function safeClientCallback(raw: string | null): string | null {
  return safeRedirectTarget(raw, window.location.origin, { allowSiblingHosts: true });
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [confirmByMail, setConfirmByMail] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  // True while the form signs in: the submit handler leads on from there, and
  // the effect below must not start a second navigation that aborts the
  // first (AO2-11).
  const submitting = useRef(false);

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

  async function handleSubmit(e: React.FormEvent) {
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
      const wait = /^rate_limited_(\d+)$/.exec(result.code ?? "");
      const minutes = wait ? Number(wait[1]) : 0;
      setError(
        !wait
          ? "Ungültige E-Mail oder Passwort."
          : minutes <= 1
            ? "Zu viele Anmeldeversuche. Bitte versuchen Sie es in einer Minute erneut."
            : `Zu viele Anmeldeversuche. Bitte versuchen Sie es in ${minutes} Minuten erneut.`,
      );
      setLoading(false);
      submitting.current = false;
      return;
    }

    // Redirect to callbackUrl if provided (e.g. OAuth flow), otherwise role-based default.
    // Only same-origin URLs are honoured.
    const callbackUrl = safeClientCallback(searchParams.get("callbackUrl"));
    if (callbackUrl) {
      window.location.href = callbackUrl;
      return;
    }

    // Fetch session to determine redirect target
    const res = await fetch("/api/auth/session");
    const session = await res.json();
    const role = session?.user?.role;

    if (isAboveRestaurantRole(role)) {
      router.push("/platform");
    } else {
      router.push("/admin/dashboard");
    }
  }

  return (
    <AuthShell title="Anmelden">
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <AuthField
          label="E-Mail"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={(e) => validateField("email", e.target.value)}
          placeholder="name@ihr-restaurant.de"
          autoComplete="email"
          error={fieldErrors.email}
        />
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

      <div className="mt-6 flex flex-col items-start">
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

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
