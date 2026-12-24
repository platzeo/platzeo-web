"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { LOYALTY_ADDON, LOYALTY_REDEEM_GRACE_DAYS, type CreditUnit } from "@/lib/billing/plans";
import {
  STRIPE_UNAVAILABLE_NOTE,
  formatAmount,
  formatDate,
  grossAmount,
  invoiceStatusLabel,
  ledgerDeltaText,
  ledgerReasonLabel,
  loyaltyText,
  perMonth,
  type BillingOverviewPayload,
  type InvoicesPayload,
} from "@/lib/billing/page-texts";
import {
  ConfirmAction,
  InlineError,
  Muted,
  Section,
  Statement,
  billingRequest,
  useBillingAction,
} from "./shared";

const cellHead =
  "px-2 py-2 text-left text-xs font-medium text-[var(--color-on-surface-variant)] sm:px-3";
const cell = "px-2 py-2 text-sm text-[var(--color-on-surface)] sm:px-3";

// ── Reservation packs ────────────────────────────────────────────────

const LEDGER_PREVIEW = 6;

/** How many packs, and on to the payment. */
function BuyPacks({
  pack,
  noun,
  path,
}: {
  pack: BillingOverviewPayload["catalogue"]["pack"];
  /** What a pack holds, "Reservierungen". */
  noun: string;
  path: string;
}) {
  const [quantity, setQuantity] = useState(1);
  const buy = useBillingAction();
  return (
    <>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="min-w-0 max-w-full text-sm text-[var(--color-on-surface)]">
          <span className="block text-xs text-[var(--color-on-surface-variant)]">Anzahl</span>
          <select
            className="mt-1 h-10 max-w-full rounded-md bg-[var(--color-surface-container-low)] px-3 text-sm text-[var(--color-on-surface)] pointer-coarse:h-11 pointer-coarse:text-base"
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value))}
            disabled={buy.pending}
          >
            {Array.from({ length: pack.maxQuantity }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "Paket" : "Pakete"}: {n * pack.size} {noun}, {grossAmount(n * pack.priceCents)}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="secondary"
          disabled={buy.pending}
          onClick={() =>
            buy.run(async () => {
              const { url } = await billingRequest<{ url: string }>(path, { json: { quantity } });
              window.location.assign(url);
              await new Promise(() => undefined);
            })
          }
        >
          {buy.pending ? "Einen Moment …" : "Weiter zur Zahlung"}
        </Button>
      </div>
      <InlineError message={buy.error} />
    </>
  );
}

/** What was bought and used, the newest first. */
function Ledger({ rows: ledger, unit }: { rows: BillingOverviewPayload["credits"]["ledger"]; unit?: CreditUnit }) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? ledger : ledger.slice(0, LEDGER_PREVIEW);
  if (ledger.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="text-sm font-medium text-[var(--color-on-surface)]">Käufe und Verbrauch</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[20rem] border-collapse">
          <thead>
            <tr>
              <th scope="col" className={cellHead}>Datum</th>
              <th scope="col" className={cellHead}>Vorgang</th>
              <th scope="col" className={`${cellHead} text-right`}>Änderung</th>
              <th scope="col" className={`${cellHead} text-right`}>Guthaben</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="odd:bg-[var(--color-surface-container-low)]">
                <td className={`${cell} whitespace-nowrap`}>{formatDate(row.createdAt)}</td>
                <td className={cell}>
                  {ledgerReasonLabel(row.reason, row.delta, unit)}
                  {row.reason === "admin" && row.note ? `: ${row.note}` : ""}
                </td>
                <td className={`${cell} text-right tabular-nums`}>{ledgerDeltaText(row.delta)}</td>
                <td className={`${cell} text-right tabular-nums`}>{row.balanceAfter}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ledger.length > LEDGER_PREVIEW && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 min-h-11 cursor-pointer text-sm text-[var(--color-primary)] hover:underline"
        >
          {showAll ? "Weniger anzeigen" : `Alle ${ledger.length} Einträge anzeigen`}
        </button>
      )}
    </div>
  );
}

/** Text messages to guests (lib/sms). Not shown where Platzeo sends none. */
export function SmsSection({ overview: o, canManage }: { overview: BillingOverviewPayload; canManage: boolean }) {
  if (!o.sms) return null;
  const { balance, ledger, pack } = o.sms;
  const canBuy = o.exempt || (o.subscription.exists && (o.status === "active" || o.status === "past_due"));
  if (!canManage && balance === 0 && ledger.length === 0) return null;
  return (
    <Section id="sms" title="SMS an Gäste">
      <p className="text-sm text-[var(--color-on-surface)]">
        Guthaben: <span className="font-display text-base font-semibold">{balance}</span> SMS
      </p>
      <Muted className="mt-2">
        Ein Paket enthält {pack.size} SMS und kostet {grossAmount(pack.priceCents)}, einmalig. Das Guthaben verfällt nicht. Welche
        Nachrichten als SMS hinausgehen, legen Sie in den Einstellungen unter „Nachrichten an Gäste“ fest.
      </Muted>
      {canManage &&
        (canBuy ? (
          <BuyPacks pack={pack} noun="SMS" path="/api/billing/sms-pack" />
        ) : (
          <Muted className="mt-3">Pakete können Sie kaufen, sobald ein Abonnement läuft.</Muted>
        ))}
      <Ledger rows={ledger} unit="sms" />
    </Section>
  );
}

export function PacksSection({
  overview: o,
  canManage,
}: {
  overview: BillingOverviewPayload;
  canManage: boolean;
}) {
  const pack = o.catalogue.pack;
  const unlimited = o.plan.reservationQuota == null;
  const live = o.subscription.exists && (o.status === "active" || o.status === "past_due");
  const canBuy = canManage && !o.exempt && live && !unlimited;
  const whyNot = o.exempt
    ? null
    : !live
      ? "Pakete können Sie kaufen, sobald ein Abonnement läuft."
      : unlimited
        ? `Der Tarif ${o.plan.name} enthält unbegrenzt viele Online-Reservierungen. Pakete brauchen Sie nicht.`
        : null;

  const ledger = o.credits.ledger;
  // Nothing to buy and nothing to show: no subscription yet, a plan without a
  // limit, an exempt account or a reader, each without any credits.
  if (!canBuy && o.credits.balance === 0 && ledger.length === 0) return null;

  return (
    <Section id="packs" title="Zusätzliche Reservierungen">
      <p className="text-sm text-[var(--color-on-surface)]">
        Guthaben:{" "}
        <span className="font-display text-base font-semibold">{o.credits.balance}</span>{" "}
        {o.credits.balance === 1 ? "Reservierung" : "Reservierungen"}
        {o.usage.packUsed > 0 && (
          <span className="text-[var(--color-on-surface-variant)]">
            {" "}
            ({o.usage.packUsed} in diesem Monat verbraucht)
          </span>
        )}
      </p>
      <Muted className="mt-2">
        Ein Paket enthält {pack.size} Online-Reservierungen und kostet {grossAmount(pack.priceCents)},
        einmalig. Das Guthaben verfällt nicht und wird erst genutzt, wenn das Monatskontingent
        aufgebraucht ist.
      </Muted>

      {canBuy ? (
        <BuyPacks pack={pack} noun="Reservierungen" path="/api/billing/pack" />
      ) : (
        canManage && whyNot && <Muted className="mt-3">{whyNot}</Muted>
      )}
      <Ledger rows={ledger} />
    </Section>
  );
}

// ── Loyalty add-on ───────────────────────────────────────────────────

export function LoyaltySection({
  overview: o,
  canManage,
  onChanged,
}: {
  overview: BillingOverviewPayload;
  canManage: boolean;
  onChanged: (message?: string) => Promise<void>;
}) {
  const text = loyaltyText(o);
  const toggle = useBillingAction();
  const live = o.subscription.exists && !o.exempt;
  const running = o.loyalty.booked && !o.loyalty.endsAt;
  const periodEnd = formatDate(o.subscription.currentPeriodEnd);

  async function set(enabled: boolean, message: string) {
    const done = await toggle.run(() =>
      billingRequest("/api/billing/addon", { json: { addon: "loyalty", enabled } }),
    );
    if (done !== undefined) await onChanged(message);
  }

  return (
    <Section id="loyalty" title={LOYALTY_ADDON.name}>
      <Statement headline={text.headline}>{text.detail}</Statement>
      {canManage && live && (
        <div className="mt-4">
          {running ? (
            <ConfirmAction
              label="Treueprogramm kündigen"
              variant="tertiary"
              destructive
              pending={toggle.pending}
              confirmLabel="Treueprogramm kündigen"
              question={
                <>
                  Das Treueprogramm läuft{periodEnd ? ` noch bis ${periodEnd}` : " bis zum Ende des bezahlten Zeitraums"}{" "}
                  und wird danach eingefroren: keine neuen Karten, Stempel oder Punkte. Bestehende
                  Karten bleiben sichtbar, verdiente Belohnungen können noch{" "}
                  {LOYALTY_REDEEM_GRACE_DAYS} Tage eingelöst werden.
                  Es wird nichts gelöscht und nichts erstattet.
                </>
              }
              onConfirm={() => set(false, "Das Treueprogramm ist gekündigt.")}
            />
          ) : (
            <ConfirmAction
              label={o.loyalty.booked ? "Treueprogramm weiterführen" : "Treueprogramm buchen"}
              pending={toggle.pending}
              confirmLabel={
                o.loyalty.booked
                  ? "Treueprogramm weiterführen"
                  : `Für ${perMonth(LOYALTY_ADDON.priceCents)} buchen`
              }
              question={
                o.loyalty.booked ? (
                  <>
                    Das Treueprogramm läuft ohne Unterbrechung weiter. Der laufende Zeitraum ist
                    bereits berechnet, dafür fällt nichts zusätzlich an.
                    {periodEnd ? ` Ab ${periodEnd}` : " Danach"} kostet es wieder{" "}
                    {perMonth(LOYALTY_ADDON.priceCents)} zusätzlich zum Tarif.
                  </>
                ) : (
                  <>
                    Das Treueprogramm kostet {perMonth(LOYALTY_ADDON.priceCents)} zusätzlich zum
                    Tarif und ist sofort nutzbar. Der anteilige Betrag für den laufenden Zeitraum
                    steht auf Ihrer nächsten Rechnung.
                  </>
                )
              }
              onConfirm={() =>
                set(
                  true,
                  o.loyalty.booked
                    ? "Das Treueprogramm läuft weiter."
                    : "Das Treueprogramm ist gebucht.",
                )
              }
            />
          )}
        </div>
      )}
      <InlineError message={toggle.error} />
    </Section>
  );
}

// ── Payment method and invoices ──────────────────────────────────────

export function PaymentSection({
  overview: o,
  canManage,
}: {
  overview: BillingOverviewPayload;
  canManage: boolean;
}) {
  const [invoices, setInvoices] = useState<InvoicesPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const portal = useBillingAction();

  useEffect(() => {
    let cancelled = false;
    billingRequest<InvoicesPayload>("/api/billing/invoices")
      .then((data) => !cancelled && setInvoices(data))
      .catch((err: Error) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Section id="payment" title="Zahlung und Rechnungen">
      {o.organisation.billingEmail && (
        <Muted>Rechnungen gehen an {o.organisation.billingEmail}.</Muted>
      )}

      {canManage && o.subscription.hasCustomer && (
        <div className="mt-4">
          <Button
            variant="secondary"
            disabled={portal.pending}
            onClick={() =>
              portal.run(async () => {
                const { url } = await billingRequest<{ url: string }>("/api/billing/portal", {
                  json: {},
                });
                window.location.assign(url);
                await new Promise(() => undefined);
              })
            }
          >
            {portal.pending ? "Einen Moment …" : "Zahlungsmittel und Rechnungsadresse ändern"}
          </Button>
          <Muted className="mt-2">
            Öffnet das Kundenportal unseres Zahlungsdienstleisters Stripe. Den Tarif ändern Sie hier
            auf dieser Seite.
          </Muted>
          <InlineError message={portal.error} />
        </div>
      )}

      <div className="mt-6">
        <h3 className="text-sm font-medium text-[var(--color-on-surface)]">Rechnungen</h3>
        {loadError ? (
          <InlineError message={`Die Rechnungen konnten nicht geladen werden. ${loadError}`} />
        ) : !invoices ? (
          <Muted className="mt-2">Rechnungen werden geladen …</Muted>
        ) : !invoices.available ? (
          <Muted className="mt-2">
            Rechnungen können gerade nicht abgerufen werden, weil die Zahlungsabwicklung nicht
            eingerichtet ist.
          </Muted>
        ) : invoices.invoices.length === 0 ? (
          <Muted className="mt-2">
            {invoices.hasCustomer
              ? "Es gibt noch keine Rechnungen."
              : "Es gibt noch keine Rechnungen. Die erste entsteht, wenn Sie einen Tarif buchen."}
          </Muted>
        ) : (
          <>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[22rem] border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className={cellHead}>Datum</th>
                    <th scope="col" className={cellHead}>Nummer</th>
                    <th scope="col" className={`${cellHead} text-right`}>Betrag</th>
                    <th scope="col" className={cellHead}>Status</th>
                    <th scope="col" className={cellHead}>
                      <span className="sr-only">Dokument</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.invoices.map((inv) => {
                    const link = inv.status === "open" ? inv.hostedUrl ?? inv.pdfUrl : inv.pdfUrl ?? inv.hostedUrl;
                    return (
                      <tr key={inv.id} className="odd:bg-[var(--color-surface-container-low)]">
                        <td className={`${cell} whitespace-nowrap`}>{formatDate(inv.createdAt)}</td>
                        <td className={cell}>{inv.number ?? "–"}</td>
                        <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>
                          {formatAmount(inv.totalCents, inv.currency)}
                        </td>
                        <td className={cell}>
                          {invoiceStatusLabel(inv.status)}
                          {inv.status === "open" && inv.amountDueCents > 0 && inv.amountDueCents !== inv.totalCents
                            ? ` (${formatAmount(inv.amountDueCents, inv.currency)})`
                            : ""}
                        </td>
                        <td className={`${cell} text-right`}>
                          {link && (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="whitespace-nowrap text-[var(--color-primary)] hover:underline"
                            >
                              {inv.status === "open" ? "Bezahlen" : "PDF"}
                              <span className="sr-only">
                                {" "}
                                Rechnung {inv.number ?? formatDate(inv.createdAt)}
                              </span>
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {invoices.hasMore && (
              <Muted className="mt-2">Ältere Rechnungen finden Sie im Kundenportal.</Muted>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

// ── Cancel ───────────────────────────────────────────────────────────

export function CancelSection({
  overview: o,
  onChanged,
}: {
  overview: BillingOverviewPayload;
  onChanged: (message?: string) => Promise<void>;
}) {
  const cancel = useBillingAction();
  const end = formatDate(o.subscription.currentPeriodEnd);

  return (
    <Section id="cancel" title="Kündigen">
      <Muted>
        Sie können jederzeit zum Ende des laufenden Abrechnungszeitraums kündigen
        {end ? ` (${end})` : ""}. Bis dahin läuft alles weiter. Danach wird die Online-Reservierung
        pausiert. Ihre Daten, bestehende Reservierungen und Ihr Paket-Guthaben bleiben erhalten, und
        Sie können jederzeit wieder einen Tarif buchen.
      </Muted>
      <div className="mt-4">
        <ConfirmAction
          label="Abonnement kündigen"
          variant="tertiary"
          destructive
          pending={cancel.pending}
          confirmLabel={end ? `Zum ${end} kündigen` : "Kündigen"}
          question={
            <>
              Ihr Abonnement endet{end ? ` am ${end}` : " zum Ende des Abrechnungszeitraums"}. Ab dann
              können Gäste nicht mehr online reservieren und sehen stattdessen Ihre Telefonnummer.
              Bis dahin können Sie die Kündigung hier zurücknehmen.
            </>
          }
          onConfirm={async () => {
            const done = await cancel.run(() => billingRequest("/api/billing/cancel", { json: {} }));
            if (done !== undefined) await onChanged("Ihre Kündigung ist vorgemerkt. Sie erhalten eine Bestätigung per E-Mail.");
          }}
        />
      </div>
      <InlineError message={cancel.error} />
    </Section>
  );
}

export function PaymentsUnavailableNote() {
  return <Muted>{STRIPE_UNAVAILABLE_NOTE}</Muted>;
}
