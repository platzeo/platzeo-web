"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";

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
            Passwort zurücksetzen
          </p>
        </div>

        {submitted ? (
          <div className="space-y-6">
            <div className="rounded-md bg-[var(--color-surface-container)] px-4 py-4">
              <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
                Falls ein Konto mit dieser E-Mail existiert, haben wir Ihnen einen Link
                zum Zurücksetzen gesendet. Bitte prüfen Sie Ihren Posteingang.
              </p>
            </div>
            <Link
              href="/login"
              className="block text-center text-sm text-[var(--color-primary)] hover:underline"
            >
              Zurück zur Anmeldung
            </Link>
          </div>
        ) : (
          <>
            <form onSubmit={handleSubmit} className="space-y-6">
              <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
                Geben Sie Ihre E-Mail-Adresse ein. Wir senden Ihnen einen Link zum
                Zurücksetzen Ihres Passworts.
              </p>

              <Input
                label="E-Mail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@platzeo.de"
                autoComplete="email"
                required
              />

              {error && (
                <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
                  <p className="text-sm text-[var(--color-on-error-container)]">{error}</p>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={loading || !email.trim()}>
                {loading ? "Senden..." : "Link senden"}
              </Button>
            </form>

            <p className="text-center mt-6">
              <Link
                href="/login"
                className="text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-primary)] transition-colors"
              >
                Zurück zur Anmeldung
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
