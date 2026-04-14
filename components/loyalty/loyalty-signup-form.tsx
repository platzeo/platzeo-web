"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

export function LoyaltySignupForm({ slug, primaryColor }: { slug: string; primaryColor: string }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/${slug}/loyalty/cards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, email, phone: phone || undefined }),
      });
      if (res.status === 429) {
        setError("Zu viele Anfragen. Bitte später erneut versuchen.");
      } else if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || "Etwas ist schiefgelaufen.");
      } else {
        setDone(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-5 text-center">
        <div className="text-lg font-semibold text-emerald-900">Karte unterwegs!</div>
        <p className="text-sm text-emerald-800 mt-1">
          Wir haben dir deine Treuekarte per E-Mail geschickt. Öffne die Mail auf deinem Handy, um sie zu Apple Wallet oder Google Wallet hinzuzufügen.
        </p>
      </div>
    );
  }

  const inputCls =
    "w-full px-3 py-2 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-slate-400";

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <input className={inputCls} placeholder="Vorname" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
        <input className={inputCls} placeholder="Nachname" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
      </div>
      <input className={inputCls} type="email" placeholder="E-Mail" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input className={inputCls} placeholder="Telefon (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
      {error && <div className="text-sm text-red-600">{error}</div>}
      <button
        type="submit"
        disabled={submitting}
        className="w-full py-3 rounded-lg font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-2"
        style={{ backgroundColor: primaryColor }}
      >
        {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
        Karte anfordern
      </button>
      <p className="text-xs text-slate-400 text-center">
        Mit dem Absenden stimmst du der Speicherung deiner Daten zur Verwaltung der Treuekarte zu.
      </p>
    </form>
  );
}
