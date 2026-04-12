"use client";

import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import Link from "next/link";

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      }
    >
      <ResetPasswordPageInner />
    </Suspense>
  );
}

function ResetPasswordPageInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (password.length < 8) {
      errors.password = "Passwort muss mindestens 8 Zeichen lang sein";
    }
    if (password !== confirmPassword) {
      errors.confirmPassword = "Passwörter stimmen nicht überein";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Ein Fehler ist aufgetreten.");
        return;
      }

      setSuccess(true);
      setTimeout(() => {
        window.location.href = "/login";
      }, 3000);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <div className="w-full max-w-sm mx-4 text-center">
          <img src="/logos/platzeo-header.svg" alt="platzeo" className="h-12 w-auto mb-8 mx-auto" />
          <div className="rounded-md bg-[var(--color-error-container)] px-4 py-4 mb-6">
            <p className="text-sm text-[var(--color-on-error-container)]">
              Ungültiger Link. Bitte fordern Sie einen neuen Link an.
            </p>
          </div>
          <Link
            href="/forgot-password"
            className="text-sm text-[var(--color-primary)] hover:underline"
          >
            Neuen Link anfordern
          </Link>
        </div>
      </div>
    );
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
            Neues Passwort festlegen
          </p>
        </div>

        {success ? (
          <div className="space-y-6">
            <div className="rounded-md bg-[var(--color-surface-container)] px-4 py-4">
              <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
                Ihr Passwort wurde erfolgreich geändert. Sie werden in Kürze zur
                Anmeldung weitergeleitet…
              </p>
            </div>
            <Link
              href="/login"
              className="block text-center text-sm text-[var(--color-primary)] hover:underline"
            >
              Jetzt anmelden
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <Input
              label="Neues Passwort"
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setFieldErrors({}); }}
              placeholder="Mindestens 8 Zeichen"
              autoComplete="new-password"
              error={fieldErrors.password}
            />
            <Input
              label="Passwort bestätigen"
              type="password"
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setFieldErrors({}); }}
              placeholder="Passwort wiederholen"
              autoComplete="new-password"
              error={fieldErrors.confirmPassword}
            />

            {error && (
              <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
                <p className="text-sm text-[var(--color-on-error-container)]">{error}</p>
                {error.includes("abgelaufen") && (
                  <Link
                    href="/forgot-password"
                    className="text-sm text-[var(--color-error)] hover:underline mt-1 inline-block"
                  >
                    Neuen Link anfordern
                  </Link>
                )}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Speichern..." : "Passwort ändern"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
