"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthButton, AuthField, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { goToStartPage, signInWithTicket } from "@/lib/sign-in-client";

/** The form of /reset-password. The page has checked that the link is alive. */
export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();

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
      // Straight in with the ticket; only if that fails, the login form.
      const next = await signInWithTicket(data.ticket);
      if (next) {
        goToStartPage(next);
        return;
      }
      setTimeout(() => {
        router.push("/login");
      }, 3000);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell title="Neues Passwort festlegen">
      {success ? (
        <div className="space-y-4">
          <AuthMessage tone="info">
            Ihr Passwort ist geändert. Sie werden angemeldet …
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
