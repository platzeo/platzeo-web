"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface Account {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
}

export function SettingsForm({ account }: { account: Account }) {
  const [form, setForm] = useState({
    firstName: account.firstName,
    lastName: account.lastName,
    phone: account.phone ?? "",
  });
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setField(k: keyof typeof form, v: string) {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/my/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        setError("Speichern fehlgeschlagen. Bitte erneut versuchen.");
        return;
      }
      setSaved(true);
    } catch {
      setError("Ein Fehler ist aufgetreten.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-[var(--color-surface-container)] p-6">
        <h2 className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-5">
          Persönliche Daten
        </h2>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname"
              value={form.firstName}
              onChange={(e) => setField("firstName", e.target.value)}
              autoComplete="given-name"
              required
            />
            <Input
              label="Nachname"
              value={form.lastName}
              onChange={(e) => setField("lastName", e.target.value)}
              autoComplete="family-name"
              required
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              E-Mail
            </span>
            <p className="py-2 text-sm text-[var(--color-on-surface)] border-b border-[var(--color-outline-variant)]">
              {account.email}
            </p>
            <p className="text-xs text-[var(--color-outline)]">
              E-Mail-Adresse kann nicht geändert werden.
            </p>
          </div>

          <Input
            label="Telefon (optional)"
            type="tel"
            value={form.phone}
            onChange={(e) => setField("phone", e.target.value)}
            autoComplete="tel"
          />

          {error && (
            <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
              <p className="text-sm text-[var(--color-on-error-container)]">{error}</p>
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <Button type="submit" disabled={loading}>
              {loading ? "Speichern..." : "Speichern"}
            </Button>
            {saved && (
              <span className="text-sm text-[var(--color-primary)] font-medium">
                Gespeichert
              </span>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
