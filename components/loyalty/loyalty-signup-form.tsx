"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { todayStr } from "@/lib/dates";

export function LoyaltySignupForm({
  slug,
  primaryColor,
  requirePhone = false,
  requireBirthday = false,
  consentText,
}: {
  slug: string;
  primaryColor: string;
  /** Mirrors program.signupRequirePhone - the API rejects without it. */
  requirePhone?: boolean;
  /** Mirrors program.signupRequireBirthday - the API rejects without it. */
  requireBirthday?: boolean;
  /** program.signupConsentText; falls back to the default privacy note. */
  consentText?: string | null;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [birthday, setBirthday] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<null | { emailSent: boolean }>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/${slug}/loyalty/cards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName,
          lastName,
          email,
          phone: phone || undefined,
          birthday: birthday || undefined,
        }),
      });
      if (res.status === 429) {
        setError("Zu viele Anfragen. Bitte später erneut versuchen.");
      } else if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || "Etwas ist schiefgelaufen.");
      } else {
        const body = (await res.json().catch(() => ({}))) as { emailSent?: boolean };
        setDone({ emailSent: body.emailSent !== false });
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    if (!done.emailSent) {
      return (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 text-center">
          <div className="text-lg font-semibold text-amber-900">Karte erstellt</div>
          <p className="text-sm text-amber-800 mt-1">
            Deine Treuekarte wurde angelegt, aber die E-Mail konnte gerade nicht gesendet werden. Bitte wende dich an das Restaurant, damit dir der Link erneut geschickt wird.
          </p>
        </div>
      );
    }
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
      <input
        className={inputCls}
        type="tel"
        placeholder={requirePhone ? "Telefon" : "Telefon (optional)"}
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        required={requirePhone}
      />
      {requireBirthday && (
        <label className="block">
          <span className="block text-xs text-slate-500 mb-1">Geburtstag</span>
          <input
            className={inputCls}
            type="date"
            value={birthday}
            onChange={(e) => setBirthday(e.target.value)}
            required
            max={todayStr()}
          />
        </label>
      )}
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
      <p className="text-xs text-slate-400 text-center whitespace-pre-line">
        {consentText?.trim() ||
          "Mit dem Absenden stimmst du der Speicherung deiner Daten zur Verwaltung der Treuekarte zu."}
      </p>
    </form>
  );
}
