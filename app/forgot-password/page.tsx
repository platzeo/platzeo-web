"use client";

import { useState } from "react";
import Link from "next/link";
import { AuthButton, AuthField, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });

      if (!res.ok) {
        throw new Error("Fehler beim Senden");
      }

      setSubmitted(true);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Passwort zurücksetzen"
      intro={
        submitted
          ? undefined
          : "Geben Sie Ihre E-Mail-Adresse ein. Wir senden Ihnen einen Link zum Zurücksetzen Ihres Passworts."
      }
    >
      {submitted ? (
        <div className="space-y-4">
          <AuthMessage tone="info">
            Falls ein Konto mit dieser E-Mail existiert, haben wir Ihnen einen Link
            zum Zurücksetzen gesendet. Bitte prüfen Sie Ihren Posteingang.
          </AuthMessage>
          <Link href="/login" className={authLinkClass}>
            Zurück zur Anmeldung
          </Link>
        </div>
      ) : (
        <>
          <form onSubmit={handleSubmit} className="space-y-6">
            <AuthField
              label="E-Mail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@ihr-restaurant.de"
              autoComplete="email"
              required
            />

            {error && <AuthMessage>{error}</AuthMessage>}

            <AuthButton type="submit" disabled={loading || !email.trim()}>
              {loading ? "Senden..." : "Link senden"}
            </AuthButton>
          </form>

          <p className="mt-6">
            <Link href="/login" className={authLinkClass}>
              Zurück zur Anmeldung
            </Link>
          </p>
        </>
      )}
    </AuthShell>
  );
}
