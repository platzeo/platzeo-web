"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { AuthButton, AuthField, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main
          aria-busy="true"
          className="min-h-screen flex items-center justify-center bg-[var(--color-surface-container-lowest)]"
        >
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" aria-hidden="true" />
          <span className="sr-only">Wird geladen</span>
        </main>
      }
    >
      <ResetPasswordPageInner />
    </Suspense>
  );
}

function ResetPasswordPageInner() {
  const router = useRouter();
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
        router.push("/login");
      }, 3000);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <AuthShell title="Dieser Link ist ungültig">
        <div className="space-y-4">
          <AuthMessage>Ungültiger Link. Bitte fordern Sie einen neuen Link an.</AuthMessage>
          <Link href="/forgot-password" className={authLinkClass}>
            Neuen Link anfordern
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Neues Passwort festlegen">
      {success ? (
        <div className="space-y-4">
          <AuthMessage tone="info">
            Ihr Passwort wurde erfolgreich geändert. Sie werden in Kürze zur
            Anmeldung weitergeleitet…
          </AuthMessage>
          <Link href="/login" className={authLinkClass}>
            Jetzt anmelden
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          <AuthField
            label="Neues Passwort"
            type="password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setFieldErrors({}); }}
            hint="Mindestens 8 Zeichen"
            autoComplete="new-password"
            error={fieldErrors.password}
          />
          <AuthField
            label="Passwort bestätigen"
            type="password"
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setFieldErrors({}); }}
            autoComplete="new-password"
            error={fieldErrors.confirmPassword}
          />

          {error && (
            <AuthMessage>
              {error}{" "}
              <Link href="/forgot-password" className="font-bold underline underline-offset-2">
                Neuen Link anfordern
              </Link>
            </AuthMessage>
          )}

          <AuthButton type="submit" disabled={loading}>
            {loading ? "Speichern..." : "Passwort ändern"}
          </AuthButton>
        </form>
      )}
    </AuthShell>
  );
}
