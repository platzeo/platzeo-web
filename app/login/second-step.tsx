"use client";

import { useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { AuthButton, AuthField, AuthMessage, authLinkClass } from "@/components/marketing/auth";
import { signInWaitText } from "@/lib/sign-in-client";

const CODE_LENGTH = 6;

/** The sentence for a refused code, from the code lib/auth.ts sets. */
function refusal(code: string | undefined): string {
  switch (code) {
    case "second_step_wrong":
      return "Der Code stimmt nicht.";
    case "second_step_used":
      return "Dieser Code wurde schon verwendet. Bitte warten Sie auf den nächsten.";
    case "second_step_unavailable":
      return "Codes aus der App lassen sich im Moment nicht prüfen. Bitte verwenden Sie einen Ersatzcode.";
  }
  const wait = signInWaitText(code);
  // A day's attempts, used up by whoever knows the password: a new one
  // starts them again (lib/two-factor/store.ts).
  if (wait?.includes("Stunden")) return `${wait} Oder legen Sie über „Passwort vergessen“ ein neues Passwort fest.`;
  return wait ?? "Die Anmeldung hat nicht geklappt. Bitte versuchen Sie es erneut.";
}

/**
 * The second step of the login: the code from the authenticator app, or a
 * backup code. The account is known from the challenge in this browser
 * (lib/two-factor/challenge.ts). A complete code from the app is sent at
 * once, typed, pasted or filled in by the phone.
 */
export function SecondStep({
  onDone,
  onExpired,
  onRestart,
}: {
  onDone: () => Promise<void>;
  onExpired: () => void;
  onRestart: () => void;
}) {
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  function focusField() {
    window.setTimeout(() => field.current?.querySelector("input")?.focus(), 0);
  }

  async function submit(value: string) {
    if (busy.current) return;
    if (backup ? !value.trim() : value.length !== CODE_LENGTH) {
      setError(backup ? "Bitte geben Sie einen Ersatzcode ein." : "Der Code hat sechs Ziffern.");
      focusField();
      return;
    }
    busy.current = true;
    setError("");
    setLoading(true);
    const result = await signIn("two-factor", { code: value, redirect: false }).catch(() => null);
    if (result && !result.error) {
      await onDone();
      return;
    }
    busy.current = false;
    setLoading(false);
    if (result?.code === "second_step_expired") {
      onExpired();
      return;
    }
    if (result?.code === "second_step_unavailable") setBackup(true);
    setError(refusal(result?.code));
    setCode("");
    focusField();
  }

  function typed(value: string) {
    setError("");
    if (backup) {
      setCode(value);
      return;
    }
    const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH && code.length < CODE_LENGTH) void submit(digits);
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(code);
        }}
        noValidate
        className="space-y-6"
      >
        <div ref={field}>
          {backup ? (
            <AuthField
              key="backup"
              label="Ersatzcode"
              value={code}
              onChange={(e) => typed(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              aria-disabled={loading}
            />
          ) : (
            <AuthField
              key="app"
              label="Code aus Ihrer Authenticator-App"
              name="code"
              value={code}
              onChange={(e) => typed(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              aria-disabled={loading}
            />
          )}
        </div>
        {error && <AuthMessage>{error}</AuthMessage>}
        <AuthButton type="submit" disabled={loading}>
          {loading ? "Anmelden..." : "Anmelden"}
        </AuthButton>
      </form>
      <div className="mt-6 flex flex-col items-start">
        <button
          type="button"
          onClick={() => {
            setBackup(!backup);
            setCode("");
            setError("");
          }}
          className={`${authLinkClass} cursor-pointer`}
        >
          {backup ? "Code aus der App eingeben" : "Handy nicht zur Hand? Ersatzcode verwenden"}
        </button>
        <button type="button" onClick={onRestart} className={`${authLinkClass} cursor-pointer`}>
          Neu anmelden
        </button>
        {backup && (
          <p className="mt-2 leading-relaxed">
            Keine Ersatzcodes mehr? Schreiben Sie an{" "}
            <a href="mailto:support@platzeo.de" className="font-medium text-[var(--color-primary)] underline underline-offset-4">
              support@platzeo.de
            </a>
            .
          </p>
        )}
      </div>
    </>
  );
}
