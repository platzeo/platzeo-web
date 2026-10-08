"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { safeRedirectTarget } from "@/lib/safe-redirect";

interface Form {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
}

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Guest pages only: an outside URL in ?next= must not become the redirect.
  // Paths only, so any origin does for resolving; this also renders the same
  // on the server and in the browser.
  const next = safeRedirectTarget(searchParams.get("next"), "https://platzeo.invalid", { pathPrefix: "/my" }) ?? "/my";

  const [form, setForm] = useState<Form>({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    password: "",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setField<K extends keyof Form>(k: K, v: Form[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!form.firstName.trim() || !form.lastName.trim() || !form.email.trim()) {
      setError("Bitte fülle Vor- und Nachname sowie E-Mail aus.");
      return;
    }
    if (form.password && form.password.length < 8) {
      setError("Passwort muss mindestens 8 Zeichen lang sein.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/my/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone || undefined,
          password: form.password || undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.error === "email_taken") {
          setError(
            "Diese E-Mail wird bereits verwendet. Bitte melde dich an.",
          );
        } else {
          setError("Registrierung fehlgeschlagen. Bitte erneut versuchen.");
        }
        setLoading(false);
        return;
      }

      router.push(next);
    } catch {
      setError("Ein Fehler ist aufgetreten.");
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <h1 className="text-2xl font-bold text-[var(--color-on-surface)]">
            Konto erstellen
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            Alle deine Treuekarten an einem Ort
          </p>
        </div>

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
          <Input
            label="E-Mail"
            type="email"
            value={form.email}
            onChange={(e) => setField("email", e.target.value)}
            autoComplete="email"
            required
          />
          <Input
            label="Telefon (optional)"
            type="tel"
            value={form.phone}
            onChange={(e) => setField("phone", e.target.value)}
            autoComplete="tel"
          />
          <Input
            label="Passwort (optional)"
            type="password"
            value={form.password}
            onChange={(e) => setField("password", e.target.value)}
            placeholder="Mindestens 8 Zeichen"
            autoComplete="new-password"
          />
          <p className="text-xs text-[var(--color-outline)]">
            Kein Passwort? Kein Problem – du kannst dich jederzeit per Magic Link
            anmelden.
          </p>

          {error && (
            <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
              <p className="text-sm text-[var(--color-on-error-container)]">
                {error}
              </p>
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Konto wird erstellt..." : "Konto erstellen"}
          </Button>
        </form>

        <p className="text-center mt-6 text-sm text-[var(--color-on-surface-variant)]">
          Schon ein Konto?{" "}
          <Link
            href={`/my/login${next !== "/my" ? `?next=${encodeURIComponent(next)}` : ""}`}
            className="text-[var(--color-primary)] hover:underline"
          >
            Anmelden
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function GuestSignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
