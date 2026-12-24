"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CopyButton } from "@/components/admin/access/ui";
import { AuthButton, AuthField } from "@/components/marketing/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";

const FALLBACK = "Das hat nicht geklappt. Bitte versuchen Sie es erneut.";

const textClass = "text-sm leading-relaxed text-[var(--color-on-surface-variant)]";

function ErrorLine({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm leading-relaxed text-[var(--color-error)]">
      {children}
    </p>
  );
}

/** The six digits of the app: pasted with spaces, typed or filled in by the phone. */
export function AppCodeInput({
  value,
  onChange,
  label = "Code aus der App",
  autoFocus,
  loginPage,
}: {
  value: string;
  onChange: (code: string) => void;
  label?: string;
  autoFocus?: boolean;
  loginPage?: boolean;
}) {
  const Field = loginPage ? AuthField : Input;
  return (
    <Field
      id="two-factor-code"
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      inputMode="numeric"
      autoComplete="one-time-code"
      autoFocus={autoFocus}
      className={loginPage ? undefined : "max-w-48"}
    />
  );
}

/**
 * Sets the two-factor login up: password, key, first code, backup codes. An
 * account without a password confirms with a code by mail instead. Used in the
 * account settings and on the page for accounts that must have it
 * (app/login/two-factor), there with `loginPage`: field and button of the
 * login pages. `onDone` runs once the person has their codes.
 */
export function TwoFactorSetup({
  account,
  onDone,
  onCancel,
  loginPage,
}: {
  account: { email: string; hasPassword: boolean };
  onDone: () => void;
  onCancel?: () => void;
  loginPage?: boolean;
}) {
  const Submit = loginPage ? AuthButton : Button;
  const Field = loginPage ? AuthField : Input;
  const [password, setPassword] = useState("");
  const [mailCode, setMailCode] = useState("");
  const [mailSent, setMailSent] = useState(false);
  const [setup, setSetup] = useState<{ key: string; uri: string; image: string | null } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  // The form that had the focus is gone.
  const instruction = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (setup) instruction.current?.focus();
  }, [setup]);

  async function begin(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (account.hasPassword && !password) {
      setError("Bitte geben Sie Ihr Passwort ein.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!account.hasPassword && !mailSent) {
        await api.account.sendLoginCode(account.email);
        setMailSent(true);
        return;
      }
      const { key, uri } = await api.account.beginTwoFactor(
        account.hasPassword ? { currentPassword: password } : { mailCode },
      );
      const image = await QRCode.toDataURL(uri, { width: 400, margin: 1 }).catch(() => null);
      setSetup({ key, uri, image });
      setPassword("");
    } catch (err) {
      setError(adminErrorMessage(err, FALLBACK));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (code.length !== 6) {
      setError("Der Code hat sechs Ziffern.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setBackupCodes((await api.account.confirmTwoFactor(code)).backupCodes);
    } catch (err) {
      setError(adminErrorMessage(err, FALLBACK));
      setCode("");
      document.getElementById("two-factor-code")?.focus();
    } finally {
      setBusy(false);
    }
  }

  if (backupCodes) return <BackupCodes codes={backupCodes} onDone={onDone} loginPage={loginPage} />;

  const buttons = (label: string) => (
    <div className="flex flex-wrap gap-2">
      <Submit type="submit" disabled={busy}>
        {busy ? "Einen Moment …" : label}
      </Submit>
      {onCancel && (
        <Button variant="ghost" onClick={onCancel} type="button" disabled={busy}>
          Abbrechen
        </Button>
      )}
    </div>
  );

  if (!setup) {
    return (
      <form onSubmit={begin} noValidate className="space-y-6">
        {account.hasPassword ? (
          <Field
            id="two-factor-setup-password"
            label="Ihr Passwort"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        ) : mailSent ? (
          <Field
            key="mail-code"
            id="two-factor-mail-code"
            label="Code aus der E-Mail"
            value={mailCode}
            onChange={(e) => setMailCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
          />
        ) : (
          <p className={textClass}>Zur Bestätigung senden wir einen Code an {account.email}.</p>
        )}
        {error && <ErrorLine>{error}</ErrorLine>}
        {buttons(account.hasPassword || mailSent ? "Weiter" : "Code senden")}
      </form>
    );
  }

  return (
    <form onSubmit={confirm} noValidate className="space-y-6" data-testid="two-factor-setup">
      <div className="space-y-4">
        <p ref={instruction} tabIndex={-1} className={`${textClass} outline-none`}>
          Scannen Sie den Code mit einer Authenticator-App, zum Beispiel Google Authenticator, Microsoft Authenticator
          oder Ihrem Passwort-Manager.
        </p>
        {setup.image && (
          // A data URL made in this browser: nothing for next/image to optimise.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={setup.image} alt="QR-Code für die Authenticator-App" className="h-48 w-48" />
        )}
        <a
          href={setup.uri}
          className="hidden min-h-11 items-center text-sm font-medium text-[var(--color-primary)] underline underline-offset-4 pointer-coarse:inline-flex"
        >
          In der App auf diesem Gerät öffnen
        </a>
        <div>
          <p className={textClass}>Oder geben Sie diesen Schlüssel in der App ein:</p>
          <p
            className="mt-1 break-words font-mono text-sm text-[var(--color-on-surface)]"
            data-testid="two-factor-key"
          >
            {setup.key.replace(/(.{4})(?=.)/g, "$1 ")}
          </p>
          <div className="mt-2">
            <CopyButton value={setup.key} label="Schlüssel kopieren" />
          </div>
        </div>
      </div>
      <AppCodeInput value={code} onChange={setCode} label="Sechsstelliger Code aus der App" loginPage={loginPage} />
      {error && <ErrorLine>{error}</ErrorLine>}
      {buttons("Einschalten")}
    </form>
  );
}

/** The ten backup codes, shown this once. */
export function BackupCodes({
  codes,
  onDone,
  loginPage,
}: {
  codes: string[];
  onDone: () => void;
  loginPage?: boolean;
}) {
  const Done = loginPage ? AuthButton : Button;
  const heading = useRef<HTMLHeadingElement>(null);
  // The form that had the focus is gone.
  useEffect(() => heading.current?.focus(), []);

  function download() {
    const text = `Platzeo Ersatzcodes\r\nJeder Code gilt für eine Anmeldung.\r\n\r\n${codes.join("\r\n")}\r\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "platzeo-ersatzcodes.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-5" data-testid="backup-codes">
      <div>
        <h3
          ref={heading}
          tabIndex={-1}
          className="font-display text-base font-semibold text-[var(--color-on-surface)] outline-none"
        >
          Ihre Ersatzcodes
        </h3>
        <p className={`mt-1 ${textClass}`}>
          Mit einem Ersatzcode melden Sie sich an, wenn Ihr Handy nicht da ist. Jeder gilt einmal. Bewahren Sie die Codes
          sicher auf, sie werden nur jetzt angezeigt.
        </p>
      </div>
      <ul className="grid max-w-xs grid-cols-2 gap-x-6 gap-y-2 font-mono text-base text-[var(--color-on-surface)]">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton value={codes.join("\n")} label="Codes kopieren" />
        <Button size="sm" variant="secondary" onClick={download}>
          Herunterladen
        </Button>
      </div>
      <Done onClick={onDone}>Ich habe die Codes gespeichert</Done>
    </div>
  );
}
