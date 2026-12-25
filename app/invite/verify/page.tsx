"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthButton, AuthShell } from "@/components/marketing/auth";
import { primaryButtonClass } from "@/components/marketing/page-shell";
import { notifySetupChanged } from "@/lib/organisation/setup-events";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<Loading />}>
      <VerifyEmail />
    </Suspense>
  );
}

function Loading() {
  return (
    <main
      aria-busy="true"
      className="min-h-screen flex items-center justify-center bg-[var(--color-surface-container-lowest)]"
    >
      <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" aria-hidden="true" />
      <span className="sr-only">Wird geladen</span>
    </main>
  );
}

const buttonLinkClass = `${primaryButtonClass} !min-h-12 w-full !text-base`;

/**
 * The link from the mail that confirms the address of a new signup. It is
 * used as soon as the page opens; there is nothing to type. /login leads a
 * signed-in person straight on to their admin.
 */
function VerifyEmail() {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<"loading" | "done" | "invalid" | "error">(token ? "loading" : "invalid");
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((res) => {
        // The admin is usually open in another tab: its guide ticks the step.
        if (res.ok) notifySetupChanged();
        setState(res.ok ? "done" : res.status === 400 ? "invalid" : "error");
      })
      .catch(() => setState("error"));
  }, [token]);

  if (state === "loading") return <Loading />;

  if (state === "done") {
    return (
      <AuthShell
        title="E-Mail-Adresse bestätigt"
        intro="Danke. Sobald Öffnungszeiten, mindestens ein Tisch und ein Impressum eingetragen sind, können Sie die Buchungsseite einschalten."
      >
        <Link href="/login" className={buttonLinkClass}>
          Weiter zu platzeo
        </Link>
      </AuthShell>
    );
  }

  if (state === "error") {
    return (
      <AuthShell
        title="Der Link konnte nicht geprüft werden"
        intro="Bitte prüfen Sie Ihre Internetverbindung und laden Sie die Seite neu."
      >
        <AuthButton type="button" onClick={() => window.location.reload()}>
          Seite neu laden
        </AuthButton>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Dieser Link gilt nicht mehr"
      intro="Er ist abgelaufen, wurde schon verwendet oder durch einen neueren ersetzt. Ist Ihre Adresse noch nicht bestätigt, senden Sie sich nach der Anmeldung über den Hinweis oben in der Verwaltung einen neuen Link."
    >
      <Link href="/login" className={buttonLinkClass}>
        Zur Anmeldung
      </Link>
    </AuthShell>
  );
}
