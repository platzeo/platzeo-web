"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get("next") || "/my";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        setError("Ungültige E-Mail oder Passwort.");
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
    if (!email) {
      setError("Bitte gib deine E-Mail-Adresse ein.");
      return;
    }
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
          <h1 className="text-2xl font-bold text-[var(--color-on-surface)]">
            E-Mail versendet
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
            Falls ein Konto mit der Adresse <strong>{email}</strong> existiert,
            haben wir dir einen Anmeldelink geschickt. Bitte prüfe dein Postfach.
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

        <form onSubmit={handlePasswordLogin} className="space-y-5">
          <Input
            label="E-Mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="du@example.com"
            autoComplete="email"
            required
          />
          <Input
            label="Passwort (optional)"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            autoComplete="current-password"
          />

          {error && (
            <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
              <p className="text-sm text-[var(--color-on-error-container)]">
                {error}
              </p>
            </div>
          )}

          <div className="space-y-3">
            {password && (
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Anmelden..." : "Mit Passwort anmelden"}
              </Button>
            )}
            <Button
              type="button"
              variant={password ? "secondary" : "primary"}
              className="w-full"
              disabled={loading}
              onClick={handleMagicLink}
            >
              {loading ? "Bitte warten..." : "Magic Link senden"}
            </Button>
          </div>
        </form>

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
