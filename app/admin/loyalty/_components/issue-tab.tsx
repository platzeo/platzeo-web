"use client";

import { useRef, useState } from "react";
import { ChevronDown, Loader2, Printer, Send, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { isDateStr, todayStr, zonedEndOfDay } from "@/lib/dates";
import { maxCorrection } from "@/lib/loyalty/card-state";
import { unitPlural } from "@/lib/loyalty/units";
import { Field, Toggle, controlCls, num, unitsDative } from "./shared";
import { fieldErrorsOf, loyaltyError, loyaltyRequest } from "./request";
import type { Program } from "./types";

interface Issued {
  cardId: string;
  cardNumber: string;
  created: boolean;
  emailSent: boolean | null;
  firstName: string;
  lastName: string;
}

/** Hand a card to a guest at the restaurant. */
export function IssueTab({
  program,
  onIssued,
  onOpenCard,
}: {
  program: Program;
  /** A card was created: the list should reload. */
  onIssued: () => void;
  /** Open this card at the till (tab "Einlösen"). */
  onOpenCard: (cardNumber: string) => void;
}) {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const unit = unitPlural(program);
  const canAdjust = can("loyalty.adjust");
  const canPrint = can("loyalty.cards.issue") || can("loyalty.export");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [consent, setConsent] = useState(false);
  const [initialBalance, setInitialBalance] = useState<number | null>(0);
  /** Why the typed start balance is refused; no card is issued while this is set. */
  const [balanceProblem, setBalanceProblem] = useState<string | null>(null);
  const [customExpiry, setCustomExpiry] = useState(false);
  const [expiresOn, setExpiresOn] = useState("");
  const [noExpiry, setNoExpiry] = useState(false);
  const [adminNotes, setAdminNotes] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const resultRef = useRef<HTMLDivElement>(null);

  const welcomeBonus = program.welcomeBonus ?? 0;
  const maxStart = maxCorrection(program);

  function reset() {
    setFirstName("");
    setLastName("");
    setEmail("");
    setPhone("");
    setInitialBalance(0);
    setCustomExpiry(false);
    setExpiresOn("");
    setNoExpiry(false);
    setAdminNotes("");
    setConsent(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setErrors({});
    if (canAdjust && balanceProblem) {
      setShowAdvanced(true);
      setError(`Startguthaben: ${balanceProblem}`);
      return;
    }
    if (!consent) {
      setError("Bitte bestätigen Sie, dass der Gast der Treuekarte zugestimmt hat.");
      return;
    }
    if (customExpiry && !noExpiry && !isDateStr(expiresOn)) {
      setErrors({ expiresAt: "Bitte ein Datum wählen oder „Kein Ablaufdatum“ ankreuzen." });
      return;
    }
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        sendEmail,
      };
      if (canAdjust && initialBalance && initialBalance > 0) {
        if (program.mode === "stamp") body.initialStamps = initialBalance;
        else body.initialPoints = initialBalance;
      }
      if (customExpiry) body.expiresAt = noExpiry ? null : zonedEndOfDay(expiresOn).toISOString();
      if (canAdjust && adminNotes.trim()) body.adminNotes = adminNotes.trim();

      const answer = await loyaltyRequest<Issued>("/api/admin/loyalty/cards", { method: "POST", body });
      setIssued(answer);
      reset();
      onIssued();
      requestAnimationFrame(() => {
        resultRef.current?.scrollIntoView({ block: "nearest" });
        resultRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setErrors(fieldErrorsOf(err));
      setError(loyaltyError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function resend(cardId: string) {
    setResending(true);
    try {
      await loyaltyRequest(`/api/admin/loyalty/cards/${cardId}/resend-email`, { method: "POST" });
      showNotice({ text: "E-Mail mit der Karte gesendet." });
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      {issued && (
        <div
          ref={resultRef}
          tabIndex={-1}
          role="status"
          data-testid="loyalty-issued"
          className="bg-[var(--color-surface-container-low)] px-4 py-3 rounded-r-md outline-none space-y-2"
          style={{ borderLeft: "4px solid var(--color-primary)" }}
        >
          <p className="font-medium break-words [overflow-wrap:anywhere]">
            {issued.created
              ? `Karte ausgegeben an ${issued.firstName} ${issued.lastName}`
              : `${issued.firstName} ${issued.lastName} hat bereits eine Karte`}
            : <span className="font-mono">{issued.cardNumber}</span>
          </p>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            {issued.created
              ? issued.emailSent === true
                ? "Die E-Mail mit der Karte ist unterwegs."
                : issued.emailSent === false
                  ? "Die E-Mail mit der Karte konnte nicht gesendet werden. Bitte später erneut senden."
                  : "Es wurde keine E-Mail gesendet."
              : "Es wurde keine neue Karte ausgegeben und keine E-Mail gesendet. Unter dieser E-Mail-Adresse ist der Gast mit dem oben genannten Namen gespeichert."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => onOpenCard(issued.cardNumber)}>
              Karte öffnen
            </Button>
            {canPrint && (
              <a
                href={`/admin/loyalty/cards/${issued.cardId}/print`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center h-10 pointer-coarse:h-11 px-5 text-sm font-medium gap-2 rounded-[6px] bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]"
              >
                <Printer className="w-4 h-4" /> Drucken
              </a>
            )}
            {can("loyalty.cards.update") && (
              <Button variant="secondary" onClick={() => resend(issued.cardId)} disabled={resending}>
                {resending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                E-Mail {issued.emailSent ? "erneut " : ""}senden
              </Button>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Vorname" error={errors.firstName}>
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={100} autoComplete="off" className={controlCls} />
          </Field>
          <Field label="Nachname" error={errors.lastName}>
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={100} autoComplete="off" className={controlCls} />
          </Field>
        </div>
        <Field label="E-Mail" error={errors.email}>
          <input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={controlCls} />
        </Field>
        <Field label={`Telefon${program.signupRequirePhone ? "" : " (optional)"}`} error={errors.phone}>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={50} autoComplete="off" className={controlCls} />
        </Field>

        <button
          type="button"
          onClick={() => setShowAdvanced((s) => !s)}
          aria-expanded={showAdvanced}
          className="min-h-11 text-sm font-medium text-[var(--color-primary)] flex items-center gap-1 hover:underline"
        >
          <ChevronDown className={cn("w-4 h-4 transition-transform", showAdvanced && "rotate-180")} />
          Weitere Angaben
        </button>

        {showAdvanced && (
          <div className="space-y-4">
            {canAdjust && (
              <Field
                label={`Startguthaben in ${unit}`}
                error={balanceProblem ?? errors.initialStamps ?? errors.initialPoints}
                hint={
                  welcomeBonus > 0
                    ? `Zusätzlich zum Willkommensbonus von ${unitsDative(program, welcomeBonus)}. Höchstens ${num(maxStart)}.`
                    : `Höchstens ${num(maxStart)}.`
                }
              >
                <NumberInput
                  bare
                  className={`${controlCls} max-w-[12rem]`}
                  value={initialBalance}
                  onChange={setInitialBalance}
                  onProblem={setBalanceProblem}
                  min={0}
                  max={maxStart}
                />
              </Field>
            )}

            <div>
              <Toggle
                label="Eigenes Ablaufdatum"
                description={
                  program.expiryMonths
                    ? `Ohne Angabe gilt die Karte ${program.expiryMonths} ${program.expiryMonths === 1 ? "Monat" : "Monate"}.`
                    : "Ohne Angabe läuft die Karte nicht ab."
                }
                checked={customExpiry}
                onChange={(v) => {
                  setCustomExpiry(v);
                  if (!v) {
                    setExpiresOn("");
                    setNoExpiry(false);
                  }
                }}
              />
              {customExpiry && (
                <div className="mt-1 space-y-2 pl-8">
                  <Toggle label="Kein Ablaufdatum" checked={noExpiry} onChange={setNoExpiry} />
                  {!noExpiry && (
                    <Field label="Gültig bis" hint="Einschließlich dieses Tages." error={errors.expiresAt}>
                      <input
                        type="date"
                        value={expiresOn}
                        min={todayStr()}
                        onChange={(e) => setExpiresOn(e.target.value)}
                        className={`${controlCls} max-w-[12rem]`}
                      />
                    </Field>
                  )}
                </div>
              )}
            </div>

            {canAdjust && (
              <Field label="Interne Notiz" hint="Nur für das Team sichtbar, zum Beispiel der Anlass." error={errors.adminNotes}>
                <textarea value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} rows={2} maxLength={2000} className={controlCls} />
              </Field>
            )}
          </div>
        )}

        <div>
          <Toggle label="E-Mail mit der Karte an den Gast senden" checked={sendEmail} onChange={setSendEmail} />
          <Toggle label="Der Gast hat der Treuekarte zugestimmt." checked={consent} onChange={setConsent} />
        </div>

        {error && (
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {error}
          </p>
        )}

        <Button type="submit" disabled={submitting}>
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
          Karte ausgeben
        </Button>
      </form>
    </div>
  );
}
