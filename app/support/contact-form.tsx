"use client";

import { useState } from "react";
import Link from "next/link";
import { AuthButton, AuthField, AuthMessage } from "@/components/marketing/auth";
import { CONTACT_LIMITS, contactSchema, type ContactTopic } from "@/lib/contact/rules";

const EMPTY = { name: "", email: "", message: "" };
type Field = keyof typeof EMPTY;

/** The form on /support: name, address, message. */
export function ContactForm({ topic }: { topic: ContactTopic }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [state, setState] = useState<"open" | "sending" | "sent">("open");

  function set(field: Field, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setFailed(null);
    const parsed = contactSchema.safeParse({ ...form, topic });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.toReversed().map((i) => [i.path[0], i.message])));
      return;
    }
    setState("sending");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, topic }),
      });
      if (res.ok) return setState("sent");
      const data = (await res.json().catch(() => null)) as { error?: string; errors?: typeof errors } | null;
      if (data?.errors) setErrors(data.errors);
      else setFailed(data?.error ?? "Die Nachricht konnte nicht gesendet werden. Bitte versuchen Sie es erneut.");
    } catch {
      setFailed("Die Verbindung ist fehlgeschlagen. Bitte versuchen Sie es erneut.");
    }
    setState("open");
  }

  if (state === "sent") {
    return (
      <p role="status" className="text-lg font-bold text-[var(--color-on-surface)]">
        Ihre Nachricht ist angekommen. Wir antworten an {form.email.trim()}.
      </p>
    );
  }

  return (
    <form onSubmit={send} noValidate className="max-w-[560px] space-y-6">
      <AuthField
        id="contact-name"
        label="Name"
        value={form.name}
        onChange={(e) => set("name", e.target.value)}
        maxLength={CONTACT_LIMITS.name}
        autoComplete="name"
        error={errors.name}
      />
      <AuthField
        id="contact-email"
        label="E-Mail-Adresse"
        type="email"
        inputMode="email"
        value={form.email}
        onChange={(e) => set("email", e.target.value)}
        maxLength={CONTACT_LIMITS.email}
        autoComplete="email"
        error={errors.email}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor="contact-message" className="text-[0.9375rem] font-bold text-[var(--color-on-surface)]">
          Nachricht
        </label>
        <textarea
          id="contact-message"
          rows={5}
          value={form.message}
          onChange={(e) => set("message", e.target.value)}
          maxLength={CONTACT_LIMITS.message}
          placeholder={topic === "gruendungspartner" ? "Name und Ort Ihres Restaurants, und was Sie heute nutzen" : undefined}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={errors.message ? "contact-message-error" : undefined}
          className="input-underline w-full resize-y bg-transparent py-2 text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)]"
        />
        {errors.message && (
          <p id="contact-message-error" role="alert" className="text-[0.9375rem] leading-snug text-[var(--color-error)]">
            {errors.message}
          </p>
        )}
      </div>
      {failed && <AuthMessage>{failed}</AuthMessage>}
      <AuthButton type="submit" disabled={state === "sending"} className="sm:w-auto sm:px-8">
        {state === "sending" ? "Wird gesendet…" : "Nachricht senden"}
      </AuthButton>
      <p className="text-[0.9375rem] leading-relaxed">
        Mehr dazu, was mit Ihren Angaben geschieht, steht in der{" "}
        <Link href="/datenschutz" className="font-medium text-[var(--color-primary)] underline underline-offset-4">
          Datenschutzerklärung
        </Link>
        .
      </p>
    </form>
  );
}
