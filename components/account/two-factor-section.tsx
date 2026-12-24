"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useSession } from "next-auth/react";
import { InlineError, formatDay } from "@/components/admin/access/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { OwnTwoFactor } from "@/lib/api-types";
import { adminErrorMessage } from "@/lib/admin-errors";
import { AppCodeInput, BackupCodes, TwoFactorSetup } from "./two-factor-setup";

const FALLBACK = "Das hat nicht geklappt. Bitte versuchen Sie es erneut.";
const textClass = "text-sm leading-relaxed text-[var(--color-on-surface-variant)]";

type View = "state" | "setup" | "renew" | "remove";

/** "Zwei-Faktor-Anmeldung" of the own account, in the account settings. */
export function TwoFactorSection() {
  const { update: updateSession } = useSession();
  const [state, setState] = useState<OwnTwoFactor | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>("state");
  const [codes, setCodes] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await api.account.twoFactor());
      setLoadError(null);
    } catch (err) {
      setLoadError(adminErrorMessage(err, "Der Stand konnte nicht geladen werden."));
    }
  }, []);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  async function back() {
    setView("state");
    setCodes(null);
    await load();
    // The page's own copy of the session follows the change.
    await updateSession();
  }

  return (
    <section
      id="two-factor"
      className="bg-[var(--color-surface-container-lowest)] rounded-lg overflow-hidden"
      style={{ boxShadow: "var(--shadow-ambient)" }}
      data-testid="two-factor-section"
    >
      <div className="px-6 py-4 border-b border-[var(--color-surface-container)] flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-[var(--color-on-surface-variant)]" />
        <h2 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Zwei-Faktor-Anmeldung</h2>
      </div>
      <div className="px-6 py-6">
        <InlineError message={loadError} />
        {state && codes && <BackupCodes codes={codes} onDone={() => void back()} />}
        {state && !codes && view === "setup" && (
          <TwoFactorSetup account={state} onDone={() => void back()} onCancel={() => setView("state")} />
        )}
        {state && !codes && (view === "renew" || view === "remove") && (
          <Confirm
            key={view}
            action={view}
            hasPassword={state.hasPassword}
            onCancel={() => setView("state")}
            onDone={(result) => (result ? setCodes(result) : void back())}
          />
        )}
        {state && !codes && view === "state" && <State state={state} onView={setView} />}
      </div>
    </section>
  );
}

function State({ state, onView }: { state: OwnTwoFactor; onView: (view: View) => void }) {
  if (!state.enabledAt) {
    return (
      <div className="space-y-4">
        <p className={textClass}>
          {state.available
            ? "Beim Anmelden geben Sie zusätzlich einen Code aus einer App auf Ihrem Handy ein. Ihr Passwort allein reicht dann niemandem mehr."
            : "Die Zwei-Faktor-Anmeldung lässt sich im Moment nicht einrichten. Bitte schreiben Sie an support@platzeo.de."}
        </p>
        {state.available && (
          <Button size="sm" onClick={() => onView("setup")}>
            Einrichten
          </Button>
        )}
      </div>
    );
  }
  const left = state.backupCodesLeft;
  return (
    <div className="space-y-4">
      <p className={textClass}>
        Eingeschaltet seit {formatDay(state.enabledAt)}.{" "}
        {left === 0 ? (
          <span className="text-[var(--color-error)]">Sie haben keinen Ersatzcode mehr.</span>
        ) : (
          `Noch ${left} von 10 Ersatzcodes.`
        )}
        {state.requiredBy === "platform" && " Für Plattform-Admins ist sie Pflicht."}
        {state.requiredBy === "organisation" && " Ihre Organisation verlangt sie."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => onView("renew")}>
          Neue Ersatzcodes
        </Button>
        {!state.requiredBy && (
          <Button size="sm" variant="ghost" onClick={() => onView("remove")}>
            Ausschalten
          </Button>
        )}
      </div>
    </div>
  );
}

/** Password and code before the second step changes. */
function Confirm({
  action,
  hasPassword,
  onCancel,
  onDone,
}: {
  action: "renew" | "remove";
  hasPassword: boolean;
  onCancel: () => void;
  onDone: (backupCodes: string[] | null) => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (hasPassword && !password) {
      setError("Bitte geben Sie Ihr Passwort ein.");
      return;
    }
    if (backup ? !code.trim() : code.length !== 6) {
      setError(backup ? "Bitte geben Sie einen Ersatzcode ein." : "Der Code hat sechs Ziffern.");
      return;
    }
    setBusy(true);
    setError(null);
    const body = { code, ...(hasPassword ? { currentPassword: password } : {}) };
    try {
      if (action === "renew") onDone((await api.account.renewBackupCodes(body)).backupCodes);
      else {
        await api.account.removeTwoFactor(body);
        onDone(null);
      }
    } catch (err) {
      setError(adminErrorMessage(err, FALLBACK));
      setCode("");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <p className={textClass}>
        {action === "renew"
          ? "Sie erhalten zehn neue Ersatzcodes, die bisherigen gelten dann nicht mehr. Ihre anderen Browser werden abgemeldet."
          : "Danach reicht zum Anmelden wieder das Passwort. Ihre anderen Browser werden abgemeldet."}
      </p>
      {hasPassword && (
        <Input
          id="two-factor-password"
          label="Passwort"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          autoFocus
        />
      )}
      {backup ? (
        <Input
          id="two-factor-backup"
          label="Ersatzcode"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      ) : (
        <AppCodeInput value={code} onChange={setCode} autoFocus={!hasPassword} />
      )}
      <InlineError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" variant={action === "remove" ? "destructive" : "primary"} disabled={busy}>
          {busy ? "Einen Moment …" : action === "renew" ? "Neue Ersatzcodes erstellen" : "Ausschalten"}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="tertiary"
          disabled={busy}
          onClick={() => {
            setBackup(!backup);
            setCode("");
            setError(null);
          }}
        >
          {backup ? "Code aus der App" : "Ersatzcode verwenden"}
        </Button>
        <Button size="sm" type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}
