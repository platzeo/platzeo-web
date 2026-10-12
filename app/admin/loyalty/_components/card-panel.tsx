"use client";

import { useState } from "react";
import { Loader2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { cardProgress, maxCorrection } from "@/lib/loyalty/card-state";
import { unitLabel, unitLabelDative, unitPlural } from "@/lib/loyalty/units";
import { Field, StatusText, controlCls, dayLabel, num, units } from "./shared";
import { idempotencyKey, loyaltyError, loyaltyRequest } from "./request";
import type { CardView, LoyaltyAccess, RewardOption } from "./types";

/**
 * One card at the till: who it belongs to, what is on it, one tap to credit
 * a visit, and the rewards it can redeem. Used by the "Einlösen" tab and by
 * the card dialog of the list.
 */
export function CardPanel({
  view,
  access,
  onChanged,
  showName = true,
}: {
  view: CardView;
  /** Off where the holder's name is the title of the dialog already. */
  showName?: boolean;
  /** What the loyalty add-on allows right now. */
  access: LoyaltyAccess;
  /** Called with the fresh view after every write. */
  onChanged: (next: CardView) => void;
}) {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [correction, setCorrection] = useState<number | null>(null);
  /** Why the typed amount is refused; nothing is booked while this is set. */
  const [correctionProblem, setCorrectionProblem] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [showCorrection, setShowCorrection] = useState(false);

  const { card, program, guest, rewards } = view;
  const progress = cardProgress(card, program);
  const status = card.effectiveStatus;
  const usable = status === "active";
  const unit = unitPlural(program);

  const canStamp = can("loyalty.stamp") && access === "full" && usable && program.active;
  const canRedeem = can("loyalty.redeem") && access !== "frozen" && usable;
  const canCorrect = can("loyalty.adjust") && access === "full" && usable;
  const correctionMax = maxCorrection(program);

  async function refresh() {
    const next = await loyaltyRequest<CardView>(`/api/admin/loyalty/cards/${card.id}`);
    onChanged(next);
  }

  async function run(label: string, done: string | ((answer: Record<string, unknown>) => string), call: () => Promise<unknown>) {
    setBusy(label);
    try {
      const answer = (await call()) as Record<string, unknown>;
      await refresh();
      showNotice({ text: typeof done === "function" ? done(answer) : done });
      return true;
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  function creditVisit() {
    const amount = program.visitAmount;
    return run("visit", `${units(program, amount)} gutgeschrieben.`, () =>
      loyaltyRequest(`/api/admin/loyalty/cards/${card.id}/adjust`, {
        method: "POST",
        body: { delta: amount, type: "earn", idempotencyKey: idempotencyKey() },
      }),
    );
  }

  async function redeem(reward: RewardOption) {
    const key = reward.id ?? "main";
    const ok = await run(
      `redeem:${key}`,
      (answer) => {
        const code = (answer.reward as { couponCode?: string | null } | undefined)?.couponCode;
        return code ? `Eingelöst: ${reward.title}. Gutschein-Code: ${code}` : `Eingelöst: ${reward.title}.`;
      },
      () =>
        loyaltyRequest(`/api/admin/loyalty/cards/${card.id}/redeem`, {
          method: "POST",
          body: { rewardId: reward.id, idempotencyKey: idempotencyKey() },
        }),
    );
    if (ok) setConfirming(null);
  }

  async function correct(sign: 1 | -1) {
    if (correctionProblem) {
      showNotice({ tone: "error", text: `Nichts gebucht. ${correctionProblem}` });
      return;
    }
    if (!correction) {
      showNotice({ tone: "error", text: "Bitte eine Anzahl größer als 0 eingeben." });
      return;
    }
    if (correction > correctionMax) {
      showNotice({ tone: "error", text: `Höchstens ${num(correctionMax)} ${unit} pro Korrektur.` });
      return;
    }
    const ok = await run(
      sign > 0 ? "plus" : "minus",
      (answer) => {
        const applied = Math.abs(Number(answer.appliedDelta ?? correction));
        return sign > 0 ? `${units(program, applied)} hinzugefügt.` : `${units(program, applied)} abgezogen.`;
      },
      () =>
        loyaltyRequest(`/api/admin/loyalty/cards/${card.id}/adjust`, {
          method: "POST",
          body: {
            delta: sign * correction,
            type: "adjust",
            note: note.trim() || undefined,
            idempotencyKey: idempotencyKey(),
          },
        }),
    );
    if (ok) {
      setCorrection(null);
      setNote("");
    }
  }

  return (
    <div className="space-y-6" data-testid="loyalty-card-panel">
      <div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {showName && (
            <h3 className="font-display text-lg font-semibold break-words [overflow-wrap:anywhere] min-w-0">
              {guest.firstName} {guest.lastName}
            </h3>
          )}
          <StatusText status={status} />
        </div>
        <p className="font-mono text-sm text-[var(--color-on-surface-variant)]">{card.cardNumber}</p>
        {guest.email && <p className="text-sm text-[var(--color-on-surface-variant)] break-all">{guest.email}</p>}
        {status === "blocked" && (
          <p className="text-sm text-[var(--color-error)] mt-2">
            Diese Karte ist gesperrt. Gutschriften und Einlösungen sind erst nach dem Freigeben möglich.
          </p>
        )}
        {status === "expired" && (
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-2">
            Diese Karte ist {card.expiresAt ? `am ${dayLabel(card.expiresAt)} ` : ""}abgelaufen. Mit einem neuen
            Ablaufdatum kann sie wieder verwendet werden.
          </p>
        )}
        {!program.active && (
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-2">
            Das Treueprogramm ist ausgeschaltet: Gutschriften sind nicht möglich, verdiente Belohnungen lassen sich
            einlösen.
          </p>
        )}
      </div>

      <div>
        <p className="text-3xl font-display font-semibold tabular-nums" data-testid="loyalty-balance">
          {num(progress.current)}
          {progress.target > 0 && (
            <span className="text-lg font-normal text-[var(--color-on-surface-variant)]"> von {num(progress.target)}</span>
          )}{" "}
          <span className="text-lg font-normal">
            {progress.target > 0 ? unitLabelDative(program, progress.target) : unitLabel(program, progress.current)}
          </span>
        </p>
        {progress.target > 0 && (
          <div
            className="h-2 bg-[var(--color-surface-container)] rounded-full overflow-hidden mt-2 max-w-sm"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.target}
            aria-valuenow={Math.min(progress.current, progress.target)}
          >
            <div className="h-full bg-[var(--color-primary)] rounded-full" style={{ width: `${progress.percent}%` }} />
          </div>
        )}
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-2">
          {card.redeemedCount === 0 ? "Noch nichts eingelöst" : `${num(card.redeemedCount)}-mal eingelöst`}
          {card.lastUsedAt && ` · zuletzt genutzt am ${dayLabel(card.lastUsedAt)}`}
          {card.expiresAt && status !== "expired" && ` · gültig bis ${dayLabel(card.expiresAt)}`}
        </p>
      </div>

      {can("loyalty.stamp") && (
        <div>
          <Button size="lg" onClick={creditVisit} disabled={!canStamp || busy !== null} className="w-full sm:w-auto">
            {busy === "visit" ? <Loader2 className="w-5 h-5 animate-spin" /> : <Plus className="w-5 h-5" />}
            {units(program, program.visitAmount)} gutschreiben
          </Button>
          {access !== "full" && (
            <p className="text-sm text-[var(--color-on-surface-variant)] mt-2">
              Gutschriften sind erst wieder mit dem Zusatzmodul Treueprogramm möglich.
            </p>
          )}
        </div>
      )}

      <div>
        <h4 className="text-sm font-semibold mb-1">Belohnungen</h4>
        <ul>
          {rewards.map((r) => {
            const key = r.id ?? "main";
            const asking = confirming === key;
            return (
              <li key={key} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2" data-reward={key}>
                <div className="flex-1 min-w-[12rem]">
                  <p className="font-medium break-words">{r.title}</p>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">
                    {rewardTerms(r, program)}
                    {!r.available && r.reason ? ` · ${r.reason}` : ""}
                  </p>
                </div>
                {can("loyalty.redeem") &&
                  (asking ? (
                    <div className="flex gap-2">
                      <Button onClick={() => redeem(r)} disabled={busy !== null}>
                        {busy === `redeem:${key}` && <Loader2 className="w-4 h-4 animate-spin" />}
                        Ja, einlösen
                      </Button>
                      <Button variant="ghost" onClick={() => setConfirming(null)} disabled={busy !== null}>
                        Abbrechen
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => setConfirming(key)}
                      disabled={!r.available || !canRedeem || busy !== null}
                    >
                      Einlösen
                    </Button>
                  ))}
              </li>
            );
          })}
        </ul>
        {access === "frozen" && (
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Einlösungen sind erst wieder mit dem Zusatzmodul Treueprogramm möglich.
          </p>
        )}
      </div>

      {can("loyalty.adjust") && (
        <div>
          <button
            type="button"
            onClick={() => setShowCorrection((s) => !s)}
            aria-expanded={showCorrection}
            className="min-h-11 text-sm font-medium text-[var(--color-primary)] hover:underline"
          >
            Guthaben korrigieren
          </button>
          {showCorrection && (
            <div className="space-y-3 pt-1">
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <Field label={`Anzahl ${unit}`} error={correctionProblem ?? undefined}>
                  <NumberInput
                    bare
                    className={controlCls}
                    value={correction}
                    onChange={setCorrection}
                    onProblem={setCorrectionProblem}
                    min={1}
                    max={correctionMax}
                    disabled={!canCorrect}
                  />
                </Field>
                <Field label="Grund (optional)">
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                    disabled={!canCorrect}
                    className={controlCls}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => correct(1)} disabled={!canCorrect || busy !== null}>
                  {busy === "plus" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  Hinzufügen
                </Button>
                <Button variant="secondary" onClick={() => correct(-1)} disabled={!canCorrect || busy !== null}>
                  {busy === "minus" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Minus className="w-4 h-4" />}
                  Abziehen
                </Button>
              </div>
              <p className="text-xs text-[var(--color-on-surface-variant)]">
                Eine Korrektur zählt nicht als Besuch und nicht als Einlösung. Höchstens {num(correctionMax)} {unit} pro
                Korrektur; das Guthaben fällt nie unter 0.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function rewardTerms(r: RewardOption, program: CardView["program"]): string {
  if (r.kind === "threshold") return `Stufe ab ${num(r.cost)} ${unitLabelDative(program, r.cost)}, kostet nichts`;
  if (r.cost <= 0) return "Kostet nichts";
  if (r.deducts <= 0) return `Ab ${num(r.cost)} ${unitLabelDative(program, r.cost)}, das Guthaben bleibt`;
  if (r.kind === "main" && program.mode === "stamp") return `Volle Karte (${units(program, r.cost)}), danach beginnt sie neu`;
  return `Kostet ${units(program, r.cost)}`;
}
