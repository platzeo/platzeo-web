"use client";

import { useState } from "react";
import { Mail, X, RefreshCw } from "lucide-react";

/**
 * Shown to an account that signed in before confirming its address (a new
 * signup). The admin works as usual; only the booking page waits for the
 * confirmation (app/api/admin/setup).
 */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [dismissed, setDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (dismissed) return null;

  async function resend() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (res.ok) {
        setSent(true);
      } else if (res.status === 409) {
        // Confirmed in another tab meanwhile.
        window.location.reload();
      } else {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? "Die E-Mail konnte nicht gesendet werden.");
      }
    } catch {
      setError("Die E-Mail konnte nicht gesendet werden.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex items-center gap-3 px-5 py-2.5 bg-[var(--color-surface-container-low)] border-b border-[var(--color-surface-container)] text-sm">
      <Mail className="w-4 h-4 text-[var(--color-status-pending)] flex-shrink-0" aria-hidden />

      <p className="flex-1 text-[var(--color-on-surface-variant)]">
        Bitte bestätigen Sie Ihre E-Mail-Adresse{" "}
        <span className="text-[var(--color-on-surface)] font-medium [overflow-wrap:anywhere]">{email}</span> mit dem
        Link aus unserer E-Mail. Bis dahin können Sie alles einrichten, nur die Buchungsseite lässt sich noch nicht
        einschalten.
        {sent && <span className="text-[var(--color-on-surface)]"> Ein neuer Link ist unterwegs.</span>}
        {error && (
          <span role="alert" className="text-[var(--color-error)]">
            {" "}
            {error}
          </span>
        )}
      </p>

      <button
        type="button"
        onClick={resend}
        disabled={sending || sent}
        className="flex items-center gap-1.5 pointer-coarse:min-h-11 text-xs font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60 flex-shrink-0 transition-opacity"
      >
        <RefreshCw className={`w-3 h-3 ${sending ? "animate-spin" : ""}`} aria-hidden />
        {sent ? "Gesendet" : sending ? "Senden…" : "Link erneut senden"}
      </button>

      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="w-6 h-6 pointer-coarse:w-11 pointer-coarse:h-11 flex items-center justify-center rounded text-[var(--color-outline)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container)] transition-colors flex-shrink-0"
        aria-label="Schließen"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
