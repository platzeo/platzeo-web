"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Check, X, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";

interface Props {
  params: Promise<{ slug: string }>;
}

export default function VerifyPage({ params }: Props) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
          <Loader2 className="w-8 h-8 animate-spin text-[var(--color-outline)]" />
        </div>
      }
    >
      <VerifyPageInner params={params} />
    </Suspense>
  );
}

function VerifyPageInner({ params }: Props) {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [slug, setSlug] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<{
    valid: boolean;
    error?: string;
    status?: string;
  } | null>(null);

  useEffect(() => {
    params.then((p) => setSlug(p.slug));
  }, [params]);

  useEffect(() => {
    if (!slug || !token) {
      setLoading(false);
      return;
    }

    fetch(`/api/booking/${slug}/verify?token=${token}`)
      .then((res) => res.json())
      .then((data) => setResult(data))
      .catch(() => setResult({ valid: false, error: "network" }))
      .finally(() => setLoading(false));
  }, [slug, token]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-8 h-8 animate-spin text-[var(--color-outline)]" />
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Reservierung wird bestätigt…
          </p>
        </div>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <div className="max-w-sm mx-4 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-[var(--color-error-container)] flex items-center justify-center mx-auto">
            <X className="w-8 h-8 text-[var(--color-error)]" />
          </div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
            Ungültiger Link
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Kein Bestätigungstoken angegeben.
          </p>
        </div>
      </div>
    );
  }

  // Success
  if (result?.valid) {
    const isPending = result.status === "pending";
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <div className="max-w-sm mx-4 text-center space-y-4">
          <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center mx-auto">
            <Check className="w-8 h-8 text-[var(--color-on-primary)]" />
          </div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
            {isPending ? "E-Mail bestätigt!" : "Reservierung bestätigt!"}
          </h1>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            {isPending
              ? "Ihre E-Mail wurde bestätigt. Das Restaurant wird Ihre Anfrage in Kürze bearbeiten. Sie erhalten eine weitere E-Mail mit der Bestätigung."
              : "Ihre Reservierung wurde erfolgreich bestätigt. Sie erhalten in Kürze eine Bestätigung per E-Mail."}
          </p>
          {slug && (
            <Link href={`/${slug}`}>
              <Button variant="tertiary" className="mt-4">
                Zurück zur Buchungsseite
              </Button>
            </Link>
          )}
        </div>
      </div>
    );
  }

  // Error states
  const errorType = result?.error;

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
      <div className="max-w-sm mx-4 text-center space-y-4">
        <div className="w-16 h-16 rounded-full bg-[var(--color-error-container)] flex items-center justify-center mx-auto">
          {errorType === "expired" ? (
            <Clock className="w-8 h-8 text-[var(--color-error)]" />
          ) : (
            <X className="w-8 h-8 text-[var(--color-error)]" />
          )}
        </div>
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
          {errorType === "expired"
            ? "Link abgelaufen"
            : errorType === "already_verified"
              ? "Bereits bestätigt"
              : "Ungültiger Link"}
        </h1>
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          {errorType === "expired"
            ? "Der Bestätigungslink ist abgelaufen. Ihre Reservierung wurde automatisch storniert. Bitte buchen Sie erneut."
            : errorType === "already_verified"
              ? "Diese Reservierung wurde bereits bestätigt."
              : "Der Bestätigungslink ist ungültig. Bitte überprüfen Sie den Link in Ihrer E-Mail."}
        </p>
        {slug && errorType === "expired" && (
          <Link href={`/${slug}`}>
            <Button className="mt-4">
              Neue Reservierung
            </Button>
          </Link>
        )}
      </div>
    </div>
  );
}
