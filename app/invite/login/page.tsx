"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthButton, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { primaryButtonClass } from "@/components/marketing/page-shell";

/**
 * Behind the link of the mail "Bitte bestätigen Sie Ihre Anmeldung": the
 * account's login ceiling was reached and somebody signed in with the right
 * password from an address the account had not used (lib/login-address.ts).
 * The button lets that address in; nothing happens by opening the page.
 */
export default function LoginAddressPage() {
  return (
    <Suspense fallback={<Loading />}>
      <LoginAddress />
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

type View =
  | { kind: "loading" }
  | { kind: "pending"; address: string }
  | { kind: "confirmed" }
  | { kind: "message"; title: string; body: string; action: "login" | "reload" };

const buttonLinkClass = `${primaryButtonClass} !min-h-12 w-full !text-base`;

const INVALID: View = {
  kind: "message",
  title: "Dieser Link ist ungültig",
  body: "Bitte öffnen Sie den Link noch einmal direkt aus der E-Mail. Gibt es mehrere E-Mails, gilt jeweils der Link der E-Mail zu Ihrem letzten Anmeldeversuch.",
  action: "login",
};

const EXPIRED: View = {
  kind: "message",
  title: "Dieser Link ist abgelaufen",
  body: "Der Link war 30 Minuten gültig. Melden Sie sich bitte noch einmal an. Falls wieder eine Bestätigung nötig ist, erhalten Sie eine neue E-Mail.",
  action: "login",
};

function LoginAddress() {
  const token = useSearchParams().get("token");
  const [view, setView] = useState<View>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        setView({
          kind: "message",
          title: "Dieser Link ist unvollständig",
          body: "In der Adresse fehlt ein Teil des Links. Bitte öffnen Sie ihn noch einmal direkt aus der E-Mail.",
          action: "login",
        });
        return;
      }
      try {
        const res = await fetch(`/api/auth/login-address?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (data.state === "pending" && typeof data.address === "string") {
          setView({ kind: "pending", address: data.address });
        } else if (data.state === "confirmed") setView({ kind: "confirmed" });
        else if (data.state === "expired") setView(EXPIRED);
        else setView(INVALID);
      } catch {
        if (!cancelled) {
          setView({
            kind: "message",
            title: "Der Link konnte nicht geprüft werden",
            body: "Bitte prüfen Sie Ihre Internetverbindung und laden Sie die Seite neu.",
            action: "reload",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login-address", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.state === "confirmed") setView({ kind: "confirmed" });
      else if (data.state === "expired") setView(EXPIRED);
      else if (data.state === "invalid") setView(INVALID);
      else setError(data.error || "Das hat nicht geklappt. Bitte versuchen Sie es erneut.");
    } catch {
      setError("Das hat nicht geklappt. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.");
    } finally {
      setBusy(false);
    }
  }

  if (view.kind === "loading") return <Loading />;

  if (view.kind === "message") {
    return (
      <AuthShell title={view.title} intro={view.body}>
        {view.action === "reload" ? (
          <AuthButton type="button" onClick={() => window.location.reload()}>
            Seite neu laden
          </AuthButton>
        ) : (
          <Link href="/login" className={buttonLinkClass}>
            Zur Anmeldung
          </Link>
        )}
      </AuthShell>
    );
  }

  if (view.kind === "confirmed") {
    return (
      <AuthShell
        title="Die Anmeldung ist bestätigt"
        intro="Melden Sie sich jetzt noch einmal an, in dem Browser oder Gerät, in dem Sie es eben versucht haben. Die Bestätigung gilt für den Internetanschluss, von dem der Versuch kam."
      >
        <Link href="/login" className={buttonLinkClass}>
          Zur Anmeldung
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Anmeldung bestätigen"
      intro="Für Ihr platzeo-Konto gab es sehr viele Anmeldeversuche. Deshalb fragen wir nach, bevor eine Anmeldung aus einem Netz gelingt, aus dem Sie sich bisher nicht angemeldet haben."
    >
      <div className="space-y-6">
        <div className="text-[0.9375rem] leading-relaxed">
          <p>Jemand hat sich mit Ihrem richtigen Passwort angemeldet, von dieser Internet-Adresse:</p>
          <p className="mt-2 break-all text-lg font-bold text-[var(--color-on-surface)]">{view.address}</p>
        </div>
        {error && <AuthMessage>{error}</AuthMessage>}
        <AuthButton type="button" disabled={busy} onClick={confirm}>
          {busy ? "Wird bestätigt …" : "Das war ich, Anmeldung zulassen"}
        </AuthButton>
        <p className="text-[0.9375rem] leading-relaxed">
          Sie waren das nicht? Dann schließen Sie diese Seite und legen Sie ein neues Passwort fest: Wer sich
          angemeldet hat, kennt Ihr jetziges.
        </p>
        <Link href="/forgot-password" className={authLinkClass}>
          Neues Passwort festlegen
        </Link>
      </div>
    </AuthShell>
  );
}
