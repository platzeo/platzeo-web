"use client";

import { Suspense, useEffect, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { loginSchema, zodFieldErrors } from "@/lib/validations";
import { isAboveRestaurantRole } from "@/lib/permissions/roles";

// Accept only same-origin absolute URLs or relative paths for callbackUrl.
// Anything else is dropped to avoid open-redirect phishing.
function safeClientCallback(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith("//")) return null;
  if (s.startsWith("/") && !s.startsWith("/\\")) return s;
  try {
    const target = new URL(s, window.location.origin);
    if (target.origin === window.location.origin) {
      return target.toString();
    }
    const baseHost = window.location.host.toLowerCase();
    const suffix = baseHost.startsWith("www.") ? baseHost.slice(4) : baseHost;
    const th = target.host.toLowerCase();
    if (th === suffix || th.endsWith("." + suffix)) {
      if (target.protocol === "https:" || target.protocol === "http:") {
        return target.toString();
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  // If already authenticated and there's a callbackUrl, redirect immediately
  useEffect(() => {
    if (status === "authenticated" && session) {
      const callbackUrl = safeClientCallback(searchParams.get("callbackUrl"));
      if (callbackUrl) {
        window.location.href = callbackUrl;
      } else {
        const role = session.user?.role;
        if (isAboveRestaurantRole(role)) {
          router.push("/platform/restaurants");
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

    const validation = loginSchema.safeParse({ email, password });
    if (!validation.success) {
      setFieldErrors(zodFieldErrors(validation.error));
      return;
    }
    setFieldErrors({});
    setLoading(true);

    const result = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });

    if (result?.error) {
      setError("Ungültige E-Mail oder Passwort.");
      setLoading(false);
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
      router.push("/platform/restaurants");
    } else {
      router.push("/admin/dashboard");
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
      <div className="w-full max-w-sm mx-4">
        {/* Logo */}
        <div className="flex flex-col items-center mb-10">
          <img
            src="/logos/platzeo-header.svg"
            alt="platzeo"
            className="h-12 w-auto mb-4"
          />
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            Melden Sie sich an
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-6">
          <Input
            label="E-Mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={(e) => validateField("email", e.target.value)}
            placeholder="admin@platzeo.de"
            autoComplete="email"
            error={fieldErrors.email}
          />
          <Input
            label="Passwort"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={(e) => validateField("password", e.target.value)}
            placeholder="••••••••"
            autoComplete="current-password"
            error={fieldErrors.password}
          />

          {error && (
            <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
              <p className="text-sm text-[var(--color-on-error-container)]">{error}</p>
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Anmelden..." : "Anmelden"}
          </Button>
        </form>

        {/* Forgot password stub */}
        <p className="text-center mt-6">
          <a
            href="/forgot-password"
            className="text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors"
          >
            Passwort vergessen?
          </a>
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
