"use client";

import { useState } from "react";
import { Mail, X, RefreshCw } from "lucide-react";

export function VerifyEmailBanner({ email }: { email: string }) {
  const [dismissed, setDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  if (dismissed) return null;

  async function resend() {
    setSending(true);
    try {
      await fetch("/api/auth/resend-invite", { method: "POST" });
      setSent(true);
      setTimeout(() => setSent(false), 4000);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex items-center gap-3 px-5 py-2.5 bg-[var(--color-surface-container-low)] border-b border-[var(--color-surface-container)] text-sm">
      <Mail className="w-4 h-4 text-[var(--color-status-pending)] flex-shrink-0" />

      <p className="flex-1 text-[var(--color-on-surface-variant)]">
        Bitte bestätigen Sie Ihre E-Mail-Adresse.{" "}
        <span className="text-[var(--color-on-surface)] font-medium">
          {email}
        </span>
        {" - "}
        <span className="text-xs text-[var(--color-outline)]">
          Prüfen Sie Ihren Posteingang und klicken Sie auf den Link, um Ihr
          Passwort festzulegen.
        </span>
      </p>

      <button
        type="button"
        onClick={resend}
        disabled={sending || sent}
        className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60 flex-shrink-0 transition-opacity"
      >
        <RefreshCw className={`w-3 h-3 ${sending ? "animate-spin" : ""}`} />
        {sent ? "Gesendet!" : sending ? "Senden…" : "Erneut senden"}
      </button>

      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="w-6 h-6 flex items-center justify-center rounded text-[var(--color-outline)] hover:text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container)] transition-colors flex-shrink-0"
        aria-label="Schließen"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
