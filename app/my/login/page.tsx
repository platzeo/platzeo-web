"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Mail, KeyRound } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { safeRedirectTarget } from "@/lib/safe-redirect";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Guest pages only: an outside URL in ?next= must not become the redirect.
  // Paths only, so any origin does for resolving; this also renders the same
  // on the server and in the browser.
  const next = safeRedirectTarget(searchParams.get("next"), "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";

  const [step, setStep] = useState<"email" | "password">("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);

  function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setError(null);
    setStep("password");
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(
          data?.error === "email_not_verified"
            ? "Bitte bestätige zuerst deine E-Mail-Adresse. Wir haben dir den Link dafür gerade noch einmal geschickt."
            : "Ungültige E-Mail oder Passwort.",
        );
        setLoading(false);
        return;
      }
      router.push(next);
    } catch {
      setError("Ein Fehler ist aufgetreten.");
      setLoading(false);
    }
  }

  async function handleMagicLink() {
    setError(null);
    setLoading(true);
    try {
      await fetch("/api/my/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      setMagicSent(true);
    } catch {
      setError("Ein Fehler ist aufgetreten.");
    } finally {
      setLoading(false);
    }
  }

  if (magicSent) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center mx-auto">
            <Mail className="w-6 h-6 text-[var(--color-primary)]" />
          </div>
          <h1 className="text-2xl font-bold text-[var(--color-on-surface)]">
            E-Mail versendet
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
            Falls ein Konto mit der Adresse <strong>{email}</strong> existiert,
            haben wir dir einen Anmeldelink geschickt. Bitte prüfe dein
            Postfach.
          </p>
          <p className="text-xs text-[var(--color-outline)]">
            Der Link ist 15 Minuten gültig.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <h1 className="text-2xl font-bold text-[var(--color-on-surface)]">
            Anmelden
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            Zugriff auf deine Treuekarten
          </p>
        </div>

        {/* Step 1 - Email */}
        {step === "email" && (
          <form onSubmit={handleEmailSubmit} className="space-y-5">
            <Input
              label="E-Mail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="du@example.com"
              autoComplete="email"
              autoFocus
              required
            />
            <Button type="submit" className="w-full">
              Weiter
            </Button>
          </form>
        )}

        {/* Step 2 - Choose method */}
        {step === "password" && (
          <div className="space-y-4">
            {/* Email recap with back button */}
            <button
              type="button"
              onClick={() => { setStep("email"); setError(null); setPassword(""); }}
              className="flex items-center gap-1.5 text-sm text-[var(--color-outline)] hover:text-[var(--color-on-surface)] transition-colors mb-6"
            >
              <ChevronLeft className="w-4 h-4" />
              {email}
            </button>

            {/* Option 1 - Magic Link */}
            <div className="rounded-xl border border-[var(--color-surface-container-high)] bg-white p-4">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-8 h-8 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center shrink-0 mt-0.5">
                  <Mail className="w-4 h-4 text-[var(--color-primary)]" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                    Magic Link
                  </p>
                  <p className="text-xs text-[var(--color-outline)] mt-0.5 leading-relaxed">
                    Wir senden dir einen Einmal-Link per E-Mail – kein Passwort
                    nötig.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={loading}
                onClick={handleMagicLink}
              >
                {loading ? "Bitte warten..." : "Link senden"}
              </Button>
            </div>

            {/* Divider */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-[var(--color-surface-container-high)]" />
              <span className="text-xs text-[var(--color-outline)]">oder</span>
              <div className="flex-1 h-px bg-[var(--color-surface-container-high)]" />
            </div>

            {/* Option 2 - Password */}
            <div className="rounded-xl border border-[var(--color-surface-container-high)] bg-white p-4">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-8 h-8 rounded-full bg-[var(--color-surface-container-low)] flex items-center justify-center shrink-0 mt-0.5">
                  <KeyRound className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[var(--color-on-surface)]">
                    Mit Passwort
                  </p>
                  <p className="text-xs text-[var(--color-outline)] mt-0.5">
                    Falls du bei der Registrierung ein Passwort gesetzt hast.
                  </p>
                </div>
              </div>
              <form onSubmit={handlePasswordLogin} className="space-y-3">
                <Input
                  label="Passwort"
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(null); }}
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
                {error && (
                  <p className="text-xs text-[var(--color-error)]">{error}</p>
                )}
                <Button
                  type="submit"
                  variant="secondary"
                  className="w-full"
                  disabled={loading || !password}
                >
                  Anmelden
                </Button>
              </form>
            </div>
          </div>
        )}

        <p className="text-center mt-6 text-sm text-[var(--color-on-surface-variant)]">
          Noch kein Konto?{" "}
          <Link
            href={`/my/signup${next !== "/my" ? `?next=${encodeURIComponent(next)}` : ""}`}
            className="text-[var(--color-primary)] hover:underline"
          >
            Registrieren
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function GuestLoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
