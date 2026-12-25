"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import { addDaysStr } from "@/lib/dates";
import { TRIAL_DAYS, planOf } from "@/lib/billing/plans";
import { endOfBerlinDay } from "@/lib/billing/time";
import { ledgerReasonLabel } from "@/lib/billing/page-texts";
import type { FailedStripeEvent, PlatformOrganisation } from "@/lib/platform/overview";
import {
  berlinDay,
  fmtDate,
  fmtDateTime,
  fmtDay,
  pausedReasonText,
  PlatformRequestError,
  platformRequest,
  plural,
  restaurantStatusText,
} from "../format";

/** What GET /api/platform/organisations/[id]/billing answers (the part used here). */
interface OrganisationBilling {
  packCredits: number;
  ledger: {
    id: string;
    delta: number;
    reason: string;
    balanceAfter: number;
    note: string | null;
    createdAt: string;
  }[];
}

const LEDGER_REASON: Record<string, string> = {
  purchase: "Paket gekauft",
  consume: "Reservierung aus Paket",
  release: "Reservierung storniert",
  refund: "Erstattung",
  dispute: "Rückbuchung",
  admin: "Manuelle Änderung",
};

const linkClass =
  "text-[var(--color-primary)] underline decoration-[var(--color-outline-variant)] underline-offset-2 hover:decoration-[var(--color-primary)]";

const fieldClass =
  "input-underline pointer-coarse:min-h-11 w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="text-sm text-[var(--color-on-surface)] break-words">{children}</dd>
    </div>
  );
}

function usageSentence(org: PlatformOrganisation, periodLabel: string): string {
  const u = org.usage;
  if (!u.metered || u.quota == null) {
    const why =
      u.unmeteredReason === "exempt"
        ? "freigestellt"
        : u.unmeteredReason === "trial"
          ? "Testphase"
          : u.unmeteredReason === "paused"
            ? "pausiert"
            : "unbegrenzt";
    return `${plural(u.counted, "Online-Reservierung", "Online-Reservierungen")} im ${periodLabel}, kein Kontingent (${why})`;
  }
  const parts = [`${u.used} von ${u.quota} im ${periodLabel}`];
  if (u.packUsed > 0) parts.push(`${u.packUsed} aus Paketen`);
  if (u.phase === "over" && u.monthsOver === 1) parts.push("schon im Vormonat über dem Limit");
  if (u.phase === "grace") parts.push(`noch ${u.graceLeft} aus Kulanz`);
  if (u.phase === "stopped") parts.push("Online-Buchung für diesen Monat geschlossen");
  return parts.join(", ");
}

/**
 * Everything about one organisation on the platform billing page: dates,
 * restaurants, usage, the pack-credit ledger and, for accounts that may
 * change billing, the switches.
 */
export function OrganisationDetail({
  org,
  periodLabel,
  failedEvents,
  onChanged,
}: {
  org: PlatformOrganisation;
  periodLabel: string;
  failedEvents: FailedStripeEvent[];
  /** Called after a change went through; the page reloads its list. */
  onChanged: (message: string) => void;
}) {
  const { canAccount } = useAccess();
  const mayManage = canAccount("platform.billing.manage");
  const [billing, setBilling] = useState<OrganisationBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allRows, setAllRows] = useState(false);

  // Reload the ledger when the balance changes (after an adjustment).
  useEffect(() => {
    let cancelled = false;
    platformRequest<OrganisationBilling>(`/api/platform/organisations/${org.id}/billing`)
      .then((body) => {
        if (!cancelled) {
          setBilling(body);
          setError(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [org.id, org.packCredits]);

  const ledger = billing?.ledger ?? [];
  const shownLedger = allRows ? ledger : ledger.slice(0, 6);

  return (
    <div className="space-y-6 text-sm">
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3">
        <Fact label="Rechnungs-E-Mail">{org.billingEmail || "–"}</Fact>
        <Fact label="Angelegt am">{fmtDate(org.createdAt)}</Fact>
        <Fact label="Abonnement bei Stripe">{org.hasLiveSubscription ? "vorhanden" : "keines"}</Fact>
        {org.trialEndsAt && (org.status === "trialing" || org.pausedReason === "trial_expired") && (
          <Fact label="Testphase bis">{fmtDateTime(org.trialEndsAt)}</Fact>
        )}
        {org.currentPeriodEnd && org.hasLiveSubscription && (
          <Fact label={org.cancelAtPeriodEnd ? "Gekündigt zum" : "Laufende Periode bis"}>
            {fmtDate(org.currentPeriodEnd)}
          </Fact>
        )}
        {org.pastDueSince && org.status === "past_due" && (
          <Fact label="Zahlung offen seit">
            {fmtDate(org.pastDueSince)}, Online-Buchung pausiert am {fmtDate(org.pausesAt)}
          </Fact>
        )}
        {org.pausedAt && (
          <Fact label={org.status === "cancelled" ? "Beendet seit" : "Pausiert seit"}>
            {fmtDate(org.pausedAt)}
            {pausedReasonText(org.pausedReason) && ` (${pausedReasonText(org.pausedReason)})`}
          </Fact>
        )}
        {org.pendingPlan && (
          <Fact label="Geplanter Tarifwechsel">
            {org.pendingPlan.name} ab {fmtDate(org.pendingPlan.from)}
          </Fact>
        )}
        {org.foundingPartner && <Fact label="Gründungspartner">ja</Fact>}
        <Fact label="Nutzung">{usageSentence(org, periodLabel)}</Fact>
      </dl>

      <div>
        <h3 className="font-medium text-[var(--color-on-surface)]">
          Restaurants{" "}
          <span className="font-normal text-[var(--color-on-surface-variant)]">
            {org.restaurantLimit == null
              ? `${org.restaurantCount}, kein Limit`
              : `${org.restaurantCount} von ${org.restaurantLimit} im Tarif ${org.plan.name}`}
          </span>
        </h3>
        {org.restaurants.length === 0 ? (
          <p className="mt-1 text-[var(--color-on-surface-variant)]">Kein Restaurant.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {org.restaurants.map((r) => (
              <li key={r.id} className="break-words">
                <Link href={`/platform/restaurants/${r.id}`} className={linkClass}>
                  {r.name}
                </Link>
                <span className="text-[var(--color-on-surface-variant)]">
                  {" "}
                  · {plural(r.counted, "Online-Reservierung", "Online-Reservierungen")} im {periodLabel}
                  {r.status !== "active" && ` · ${restaurantStatusText(r.status)}`}
                  {r.overPlanLimit && " · über dem Tariflimit, Buchungsseite geschlossen"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="font-medium text-[var(--color-on-surface)]">
          Paketguthaben{" "}
          <span className="font-normal text-[var(--color-on-surface-variant)]">
            {plural(org.packCredits, "Reservierung", "Reservierungen")}
          </span>
        </h3>
        {error ? (
          <p className="mt-1 text-[var(--color-error)]">{error}</p>
        ) : !billing ? (
          <Loader2 className="mt-2 w-4 h-4 animate-spin text-[var(--color-outline)]" />
        ) : ledger.length === 0 ? (
          <p className="mt-1 text-[var(--color-on-surface-variant)]">Noch keine Buchung auf dem Guthaben.</p>
        ) : (
          <>
            <ul className="mt-1 space-y-1">
              {shownLedger.map((row) => (
                <li key={row.id} className="grid grid-cols-[5.5rem_3rem_minmax(0,1fr)] gap-x-3">
                  <span className="text-[var(--color-on-surface-variant)]">{fmtDate(row.createdAt)}</span>
                  <span className="tabular-nums text-right font-medium">
                    {row.delta > 0 ? `+${row.delta}` : row.delta}
                  </span>
                  <span className="min-w-0 break-words">
                    {row.delta === 0 && (row.reason === "refund" || row.reason === "dispute")
                      ? ledgerReasonLabel(row.reason, 0)
                      : (LEDGER_REASON[row.reason] ?? ledgerReasonLabel(row.reason, row.delta))}
                    {row.note && `: ${row.note}`}
                    <span className="text-[var(--color-on-surface-variant)]"> · Stand {row.balanceAfter}</span>
                  </span>
                </li>
              ))}
            </ul>
            {ledger.length > shownLedger.length && (
              <button type="button" onClick={() => setAllRows(true)} className={`${linkClass} mt-2 inline-flex items-center pointer-coarse:min-h-11 cursor-pointer`}>
                Alle {ledger.length} Buchungen anzeigen
              </button>
            )}
          </>
        )}
      </div>

      {failedEvents.length > 0 && (
        <div>
          <h3 className="font-medium text-[var(--color-on-surface)]">Fehlgeschlagene Stripe-Ereignisse</h3>
          <ul className="mt-1 space-y-2">
            {failedEvents.map((event) => (
              <FailedEventItem key={event.id} event={event} onChanged={onChanged} />
            ))}
          </ul>
        </div>
      )}

      {mayManage && <Controls org={org} onChanged={onChanged} />}
    </div>
  );
}

// ── Failed events ────────────────────────────────────────────────────

/** One failed Stripe event with its error and, for managers, the replay. */
export function FailedEventItem({
  event,
  onChanged,
  showOrganisation = false,
}: {
  event: FailedStripeEvent;
  onChanged: (message: string) => void;
  showOrganisation?: boolean;
}) {
  const { canAccount } = useAccess();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function replay() {
    setPending(true);
    setError(null);
    try {
      // Events of a known organisation go through its own route; the others
      // through the platform-wide one.
      const path = event.orgId
        ? `/api/platform/organisations/${event.orgId}/billing/replay`
        : "/api/platform/billing/replay";
      const result = await platformRequest<{ failed?: boolean; ignored?: boolean; duplicate?: boolean }>(path, {
        method: "POST",
        json: { eventId: event.id },
      });
      setConfirming(false);
      if (result.failed) {
        setError("Das Ereignis ist erneut fehlgeschlagen. Die Fehlermeldung wurde aktualisiert.");
        onChanged("");
      } else {
        onChanged(
          result.ignored
            ? `Ereignis ${event.id} wurde verarbeitet und hatte nichts zu ändern.`
            : `Ereignis ${event.id} wurde verarbeitet.`,
        );
      }
    } catch (err) {
      setConfirming(false);
      // The replay answers like the webhook does, in English; say it in German.
      const status = err instanceof PlatformRequestError ? err.status : 0;
      setError(
        status === 409
          ? "Das Ereignis ist inzwischen verarbeitet und lässt sich nicht noch einmal wiederholen."
          : status === 404
            ? "Das Ereignis gibt es nicht mehr."
            : status >= 500
              ? "Das Ereignis ist erneut fehlgeschlagen. Die Fehlermeldung wurde aktualisiert."
              : err instanceof Error
                ? err.message
                : "Das Ereignis konnte nicht verarbeitet werden.",
      );
      onChanged("");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
      <div className="min-w-0">
        <p className="font-medium text-[var(--color-on-surface)] break-all">{event.type}</p>
        <p className="text-xs text-[var(--color-on-surface-variant)] break-all">
          {event.id} · empfangen {fmtDateTime(event.receivedAt)} · {plural(event.attempts, "Versuch", "Versuche")}
          {showOrganisation && ` · ${event.orgName ?? "keiner Organisation zugeordnet"}`}
        </p>
        <p className="mt-0.5 text-[var(--color-on-surface)] break-words">{event.error ?? "Kein Fehlertext gespeichert."}</p>
        {error && (
          <p role="alert" className="mt-1 text-[var(--color-error)]">
            {error}
          </p>
        )}
      </div>
      {canAccount("platform.billing.manage") && (
        <div>
          <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
            Erneut verarbeiten
          </Button>
        </div>
      )}
      <Modal open={confirming} onClose={() => !pending && setConfirming(false)} title="Ereignis erneut verarbeiten">
        <p className="text-sm text-[var(--color-on-surface)]">
          Das Ereignis <span className="break-all font-medium">{event.type}</span> wird aus den gespeicherten
          Daten noch einmal verarbeitet, so als käme es jetzt von Stripe. Je nach Ereignis ändert das den
          Abostatus, den Tarif oder das Paketguthaben
          {event.orgName ? ` von ${event.orgName}` : ""}. Sinnvoll ist das erst, wenn die Ursache des Fehlers
          behoben ist.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
            Abbrechen
          </Button>
          <Button size="sm" onClick={replay} disabled={pending}>
            {pending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Jetzt verarbeiten
          </Button>
        </div>
      </Modal>
    </li>
  );
}

// ── Switches ─────────────────────────────────────────────────────────

type Pending =
  | { kind: "exempt"; exempt: boolean }
  // Asked for while a subscription runs: the dialog says why not, and what to do.
  | { kind: "exempt_blocked" }
  | { kind: "trial"; day: string }
  | { kind: "trial_clear" }
  | { kind: "credits"; delta: number; note: string };

function Controls({ org, onChanged }: { org: PlatformOrganisation; onChanged: (message: string) => void }) {
  const ids = useId();
  const today = berlinDay(new Date());
  const trialApplies = !org.exempt && (org.status === "trialing" || org.pausedReason === "trial_expired");
  const currentTrialDay = org.trialEndsAt ? berlinDay(org.trialEndsAt) : null;
  const [trialDay, setTrialDay] = useState(
    currentTrialDay && currentTrialDay > today ? currentTrialDay : addDaysStr(today, TRIAL_DAYS),
  );
  const [delta, setDelta] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function askCredits(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(delta);
    if (!/^[+-]?\d+$/.test(delta.trim()) || n === 0) {
      setFormError("Bitte geben Sie eine ganze Zahl ungleich 0 ein, zum Beispiel 50 oder -10.");
      return;
    }
    if (note.trim().length < 3) {
      setFormError("Bitte geben Sie einen Grund an.");
      return;
    }
    if (n < 0 && org.packCredits === 0) {
      setFormError("Das Guthaben ist bereits 0.");
      return;
    }
    setFormError(null);
    setConfirm({ kind: "credits", delta: n, note: note.trim() });
  }

  function askTrial(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trialDay) || trialDay < today) {
      setFormError("Das Ende der Testphase muss heute oder später liegen.");
      return;
    }
    setFormError(null);
    setConfirm({ kind: "trial", day: trialDay });
  }

  async function send() {
    if (!confirm || confirm.kind === "exempt_blocked") return;
    setPending(true);
    setError(null);
    try {
      const body =
        confirm.kind === "exempt"
          ? { exempt: confirm.exempt }
          : confirm.kind === "trial"
            ? { trialEndsAt: endOfBerlinDay(confirm.day).toISOString() }
            : confirm.kind === "trial_clear"
              ? { trialEndsAt: null }
              : { credits: { delta: confirm.delta, note: confirm.note } };
      await platformRequest(`/api/platform/organisations/${org.id}/billing`, { method: "PATCH", json: body });
      const message =
        confirm.kind === "exempt"
          ? confirm.exempt
            ? `${org.name} ist jetzt freigestellt.`
            : `Die Freistellung von ${org.name} ist aufgehoben.`
          : confirm.kind === "trial"
            ? `Die Testphase von ${org.name} endet am ${fmtDay(confirm.day)}.`
            : confirm.kind === "trial_clear"
              ? `Das gespeicherte Ende der Testphase von ${org.name} ist entfernt.`
              : `Das Paketguthaben von ${org.name} wurde geändert.`;
      if (confirm.kind === "credits") {
        setDelta("");
        setNote("");
      }
      setConfirm(null);
      onChanged(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Änderung konnte nicht gespeichert werden.");
    } finally {
      setPending(false);
    }
  }

  const planLimit = planOf(org.plan.id).restaurantLimit;
  const newBalance = confirm?.kind === "credits" ? Math.max(0, org.packCredits + confirm.delta) : 0;

  return (
    <div className="space-y-5">
      <h3 className="font-medium text-[var(--color-on-surface)]">Verwalten</h3>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-2 items-start">
        <p className="text-[var(--color-on-surface-variant)] max-w-[62ch]">
          {org.exempt
            ? "Freigestellt: keine Abbuchung, kein Kontingent, kein Restaurant-Limit, nie pausiert."
            : org.hasLiveSubscription
              ? "Wird regulär abgerechnet. Freistellen lässt sich die Organisation erst, wenn ihr Abonnement beendet ist: Solange es läuft, wird es weiter abgebucht."
              : "Wird regulär abgerechnet. Eine Freistellung hebt Abbuchung, Kontingent und Restaurant-Limit auf; die Organisation wird nie pausiert."}
        </p>
        <div>
          <Button
            size="sm"
            variant="secondary"
            className="max-sm:h-11"
            onClick={() => {
              setError(null);
              setConfirm(
                org.exempt
                  ? { kind: "exempt", exempt: false }
                  : org.hasLiveSubscription
                    ? { kind: "exempt_blocked" }
                    : { kind: "exempt", exempt: true },
              );
            }}
          >
            {org.exempt ? "Freistellung aufheben" : "Freistellen"}
          </Button>
        </div>
      </div>

      {!trialApplies && org.trialEndsAt && !org.exempt && (
        <p className="text-[var(--color-on-surface-variant)] max-w-[62ch]" data-testid="stale-trial-end">
          Für diese Organisation ist noch ein Ende der Testphase gespeichert ({fmtDate(org.trialEndsAt)}). Sie
          ist nicht in der Testphase; das Datum hat keine Wirkung.{" "}
          <button
            type="button"
            className={`${linkClass} cursor-pointer`}
            onClick={() => {
              setError(null);
              setConfirm({ kind: "trial_clear" });
            }}
          >
            Datum entfernen
          </button>
        </p>
      )}

      {trialApplies && (
        <form onSubmit={askTrial} className="grid grid-cols-1 sm:grid-cols-[12rem_auto] gap-x-4 gap-y-2 items-end justify-start">
          <div>
            <label htmlFor={`${ids}-trial`} className="text-xs text-[var(--color-on-surface-variant)]">
              Testphase endet am
            </label>
            <input
              id={`${ids}-trial`}
              type="date"
              min={today}
              value={trialDay}
              onChange={(e) => setTrialDay(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div>
            <Button size="sm" variant="secondary" type="submit" className="max-sm:h-11">
              Testphase festlegen
            </Button>
          </div>
        </form>
      )}

      <form
        onSubmit={askCredits}
        className="grid grid-cols-1 sm:grid-cols-[8rem_minmax(0,1fr)_auto] gap-x-4 gap-y-2 items-end"
      >
        <div>
          <label htmlFor={`${ids}-delta`} className="text-xs text-[var(--color-on-surface-variant)]">
            Guthaben ändern um
          </label>
          <input
            id={`${ids}-delta`}
            inputMode="numeric"
            placeholder="z. B. 50 oder -10"
            value={delta}
            onChange={(e) => setDelta(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="min-w-0">
          <label htmlFor={`${ids}-note`} className="text-xs text-[var(--color-on-surface-variant)]">
            Grund (die Inhaberin oder der Inhaber liest ihn im Verlauf des Guthabens)
          </label>
          <input
            id={`${ids}-note`}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div>
          <Button size="sm" variant="secondary" type="submit" className="max-sm:h-11">
            Guthaben ändern
          </Button>
        </div>
      </form>
      {formError && (
        <p role="alert" className="text-[var(--color-error)]">
          {formError}
        </p>
      )}

      <Modal
        open={confirm != null}
        onClose={() => !pending && setConfirm(null)}
        title={
          confirm?.kind === "exempt"
            ? confirm.exempt
              ? "Organisation freistellen"
              : "Freistellung aufheben"
            : confirm?.kind === "exempt_blocked"
              ? "Freistellen ist noch nicht möglich"
              : confirm?.kind === "trial"
                ? "Testphase festlegen"
                : confirm?.kind === "trial_clear"
                  ? "Ende der Testphase entfernen"
                  : "Paketguthaben ändern"
        }
      >
        <div className="text-sm text-[var(--color-on-surface)] space-y-2">
          {confirm?.kind === "exempt_blocked" && (
            <div className="space-y-2 leading-relaxed" data-testid="exempt-blocked">
              <p>
                {org.name} hat ein laufendes Abonnement im Tarif {org.plan.name}
                {org.cancelAtPeriodEnd && org.currentPeriodEnd
                  ? `, gekündigt zum ${fmtDate(org.currentPeriodEnd)}`
                  : org.currentPeriodEnd
                    ? `, nächste Abbuchung am ${fmtDate(org.currentPeriodEnd)}`
                    : ""}
                . Solange es läuft, wird es weiter abgebucht. Eine Freistellung würde der Inhaberin oder dem
                Inhaber „keine Kosten“ anzeigen, obwohl die Abbuchung weiterläuft. Deshalb geht sie erst, wenn
                das Abonnement beendet ist.
              </p>
              <p>
                {org.cancelAtPeriodEnd && org.currentPeriodEnd
                  ? `Das Abonnement ist bereits gekündigt und endet am ${fmtDate(org.currentPeriodEnd)}. Danach können Sie die Organisation hier freistellen.`
                  : `So geht es: Die Inhaberin oder der Inhaber kündigt das Abonnement im Restaurant unter „Abrechnung“. Es läuft dann bis zum Ende der bezahlten Periode${org.currentPeriodEnd ? ` (${fmtDate(org.currentPeriodEnd)})` : ""} und endet. Danach können Sie die Organisation hier freistellen; pausiert wird sie dabei nicht mehr.`}
              </p>
            </div>
          )}
          {confirm?.kind === "trial_clear" && (
            <p>
              Das gespeicherte Ende der Testphase ({fmtDate(org.trialEndsAt)}) wird entfernt. Am Abonnement, am
              Status und an der Abbuchung von {org.name} ändert das nichts.
            </p>
          )}
          {confirm?.kind === "exempt" && confirm.exempt && (
            <p>
              {org.name} wird von der Abrechnung freigestellt: keine Abbuchung, kein Kontingent, kein
              Restaurant-Limit, nie pausiert. Die Inhaberin oder der Inhaber liest auf der Abrechnungsseite
              „Kostenlos freigeschaltet“.
            </p>
          )}
          {confirm?.kind === "exempt" && !confirm.exempt && (
            <p>
              Für {org.name} gelten wieder Tarif, Kontingent und Restaurant-Limit.{" "}
              {org.hasLiveSubscription
                ? "Das laufende Abonnement gilt weiter."
                : `Es beginnt eine neue Testphase von ${TRIAL_DAYS} Tagen. Danach pausiert die Online-Buchung, wenn kein Abonnement gebucht wird.`}
              {org.restaurantCount > planLimit &&
                ` Der Tarif ${org.plan.name} umfasst ${plural(planLimit, "Restaurant", "Restaurants")}: Die Buchungsseiten der jüngeren Restaurants schließen sofort.`}
            </p>
          )}
          {confirm?.kind === "trial" && (
            <p>
              Die Testphase von {org.name} endet dann am {fmtDay(confirm.day)} um 23:59 Uhr.
              {org.pausedReason === "trial_expired" &&
                " Die abgelaufene Testphase läuft damit wieder, die Online-Buchung öffnet sofort."}
            </p>
          )}
          {confirm?.kind === "credits" && (
            <>
              <p>
                Das Paketguthaben von {org.name} ändert sich von {org.packCredits} auf {newBalance}{" "}
                {newBalance === 1 ? "Reservierung" : "Reservierungen"} (
                {confirm.delta > 0 ? `+${confirm.delta}` : confirm.delta}
                {org.packCredits + confirm.delta < 0 && ", nicht unter 0"}).
              </p>
              <p className="text-[var(--color-on-surface-variant)]">
                Grund, wie ihn die Inhaberin oder der Inhaber im Verlauf liest: „Anpassung durch Platzeo:{" "}
                {confirm.note}“
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="text-[var(--color-error)]">
              {error}
            </p>
          )}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setConfirm(null)} disabled={pending} className="max-sm:h-11">
            {confirm?.kind === "exempt_blocked" ? "Schließen" : "Abbrechen"}
          </Button>
          {confirm?.kind !== "exempt_blocked" && (
            <Button size="sm" onClick={send} disabled={pending} className="max-sm:h-11">
              {pending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {confirm?.kind === "exempt"
                ? confirm.exempt
                  ? "Freistellen"
                  : "Freistellung aufheben"
                : confirm?.kind === "trial"
                  ? "Testphase festlegen"
                  : confirm?.kind === "trial_clear"
                    ? "Datum entfernen"
                    : "Guthaben ändern"}
            </Button>
          )}
        </div>
      </Modal>
    </div>
  );
}
