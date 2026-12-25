"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AdminHeader } from "@/components/admin/header";
import { useAccess } from "@/components/access-provider";
import { Button } from "@/components/ui/button";
import { isPlanId, type PlanId } from "@/lib/billing/plans";
import {
  QUOTA_RULES_TEXT,
  formatDate,
  foundingPartnerText,
  isOverview,
  monthlyTotalCents,
  perMonth,
  stateText,
  trialRunsOn,
  usageText,
  type BillingOverviewPayload,
  type BillingSummaryPayload,
} from "@/lib/billing/page-texts";
import {
  CancelSection,
  LoyaltySection,
  PacksSection,
  SmsSection,
  PaymentSection,
  PaymentsUnavailableNote,
} from "./extras";
import { PlansSection, RestaurantsSection } from "./plans";
import {
  BillingRequestError,
  InlineError,
  Meter,
  Muted,
  Section,
  Statement,
  billingRequest,
  useBillingAction,
} from "./shared";

type Flash = { tone: "ok" | "info"; text: string };

/** What the page leads with: the plan that is paid for, or why there is none. */
function planHeading(o: BillingOverviewPayload): { title: string; sub: string } {
  if (o.exempt) return { title: "Kostenlos", sub: "ohne Abonnement" };
  if (o.subscription.exists) {
    const total = monthlyTotalCents(o);
    const addon = total !== o.plan.priceCents ? ", Treueprogramm inbegriffen" : "";
    return { title: o.plan.name, sub: `${perMonth(total)}${addon}` };
  }
  if (o.status === "trialing") return { title: "Testphase", sub: "kostenlos, noch kein Tarif gebucht" };
  return {
    title: "Kein Tarif gebucht",
    sub: o.status === "cancelled" ? `zuletzt ${o.plan.name}` : "",
  };
}

export function BillingPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const hasOrganisation = useAccess().overview.restaurant?.hasOrganisation ?? false;
  const [overview, setOverview] = useState<BillingOverviewPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  // The plan chosen on the pricing page, read before the address is cleaned up.
  const [preselect] = useState<PlanId | null>(() => {
    const plan = params.get("plan");
    return isPlanId(plan) ? plan : null;
  });
  const handledReturn = useRef(false);

  const load = useCallback(async (): Promise<BillingOverviewPayload | null> => {
    // A restaurant without an organisation has no subscription to show.
    // Asking anyway answers 409 and logs a failed request in the console.
    if (!hasOrganisation) {
      setLoadError(
        "Diesem Restaurant ist keine Organisation zugeordnet, deshalb gibt es hier keine Abrechnung. Bitte wenden Sie sich an den Support.",
      );
      return null;
    }
    try {
      const data = await billingRequest<BillingSummaryPayload | BillingOverviewPayload>(
        "/api/billing/status",
      );
      if (!isOverview(data)) {
        setLoadError("Dafür fehlt Ihnen die Berechtigung.");
        return null;
      }
      setOverview(data);
      setLoadError(null);
      return data;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Die Abrechnung konnte nicht geladen werden.");
      return null;
    }
  }, [hasOrganisation]);

  // First load, including the return from Stripe Checkout.
  useEffect(() => {
    if (handledReturn.current) return;
    handledReturn.current = true;

    const checkout = params.get("checkout");
    const pack = params.get("pack");
    const plan = params.get("plan");

    (async () => {
      const first = await load();
      if (checkout || pack || plan) {
        // Keep the address clean, so a reload does not repeat the message.
        router.replace(pathname);
      }
      if (!first) return;

      if (checkout === "success") {
        // The webhook may not have arrived yet: ask the server to read the
        // subscription itself. Only people who manage billing can.
        let after: BillingOverviewPayload | null = first;
        const sync = async () => {
          try {
            await billingRequest("/api/billing/sync", { json: {} });
          } catch (err) {
            if (!(err instanceof BillingRequestError)) throw err;
          }
          return load();
        };
        if (first.canManage) after = await sync();
        if (first.canManage && after && !after.subscription.exists) {
          // Not known yet: say so, and look again a few times on our own.
          setFlash({ tone: "info", text: "Vielen Dank. Die Zahlung wird noch verarbeitet, einen Moment bitte …" });
          for (let attempt = 0; attempt < 4 && after && !after.subscription.exists; attempt++) {
            await new Promise((resolve) => window.setTimeout(resolve, 3000));
            after = await sync();
          }
        }
        setFlash(
          after?.subscription.exists
            ? { tone: "ok", text: `Vielen Dank. Ihr Tarif ${after.plan.name} ist aktiv.` }
            : {
                tone: "info",
                text: "Vielen Dank. Die Zahlung wird noch verarbeitet. Laden Sie die Seite in einem Moment neu, dann sehen Sie Ihren Tarif.",
              },
        );
      } else if (checkout === "cancelled") {
        setFlash({ tone: "info", text: "Der Bezahlvorgang wurde abgebrochen. Es wurde nichts gebucht." });
      } else if (pack === "success") {
        setFlash({
          tone: "ok",
          text: "Vielen Dank. Das Guthaben wird gutgeschrieben, sobald die Zahlung bestätigt ist. Das dauert meist nur wenige Sekunden.",
        });
        // The pack is credited by the webhook; look again shortly.
        window.setTimeout(() => void load(), 3000);
      } else if (pack === "cancelled") {
        setFlash({ tone: "info", text: "Der Kauf wurde abgebrochen. Es wurde nichts berechnet." });
      }

    })();
  }, [load, params, pathname, router]);

  const changed = useCallback(
    async (message?: string) => {
      await load();
      if (message) setFlash({ tone: "ok", text: message });
    },
    [load],
  );

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Abrechnung" subtitle={overview?.organisation.name} />
      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-10">
        <div className="max-w-3xl">
          {loadError && !overview && (
            <div>
              <InlineError message={loadError} />
              {/* Without an organisation there is nothing a retry could load. */}
              {hasOrganisation && (
                <div className="mt-4">
                  <Button variant="secondary" onClick={() => void load()}>
                    Erneut versuchen
                  </Button>
                </div>
              )}
            </div>
          )}
          {!overview && !loadError && <Muted>Die Abrechnung wird geladen …</Muted>}
          {overview && (
            <BillingContent overview={overview} flash={flash} preselect={preselect} onChanged={changed} />
          )}
        </div>
      </main>
    </div>
  );
}

function BillingContent({
  overview: o,
  flash,
  preselect,
  onChanged,
}: {
  overview: BillingOverviewPayload;
  flash: Flash | null;
  preselect: PlanId | null;
  onChanged: (message?: string) => Promise<void>;
}) {
  const canManage = o.canManage;
  const payLater = trialRunsOn(o);
  const unavailable = !o.paymentsAvailable && canManage && !o.exempt && !payLater;
  const heading = planHeading(o);
  const foundingPartner = foundingPartnerText(o);
  const state = stateText(o);
  const usage = usageText(o);
  const u = o.usage;
  const reactivate = useBillingAction();
  const portal = useBillingAction();
  const showGrace = u.metered && (u.phase === "grace" || u.phase === "stopped" || u.graceUsed > 0);

  return (
    <div className="space-y-12">
      {(flash || !canManage || unavailable) && (
        <div className="space-y-3">
          {flash && (
            <p
              role="status"
              className="rounded-lg bg-[var(--color-surface-container-low)] px-4 py-3 text-sm leading-relaxed text-[var(--color-on-surface)]"
            >
              {flash.text}
            </p>
          )}
          {!canManage && (
            <Muted>
              Sie sehen diese Seite nur lesend. Tarif und Zahlung kann die Inhaberin oder der Inhaber
              ändern.
            </Muted>
          )}
          {unavailable && <PaymentsUnavailableNote />}
        </div>
      )}

      <Section id="plan" title="Ihr Tarif">
        <p className="font-display text-3xl font-semibold text-[var(--color-on-surface)]">
          {heading.title}
        </p>
        {heading.sub && (
          <p className="mt-1 text-sm text-[var(--color-on-surface-variant)]">{heading.sub}</p>
        )}
        {foundingPartner && (
          <p
            data-testid="founding-partner-discount"
            className="mt-3 max-w-prose text-sm leading-relaxed text-[var(--color-on-surface)]"
          >
            {foundingPartner}
          </p>
        )}
        <div className="mt-5">
          <Statement tone={state.tone} headline={state.headline}>
            {state.detail}
          </Statement>
        </div>

        {canManage && !o.exempt && (
          <div className="mt-5 flex flex-wrap gap-2">
            {o.subscription.exists && o.subscription.cancelAtPeriodEnd && (
              <Button
                disabled={reactivate.pending}
                onClick={async () => {
                  const done = await reactivate.run(() =>
                    billingRequest<{ reactivated: boolean; needsCheckout: boolean }>(
                      "/api/billing/reactivate",
                      { json: {} },
                    ),
                  );
                  if (!done) return;
                  if (done.needsCheckout) {
                    await onChanged();
                    document.getElementById("plans")?.scrollIntoView({ block: "start" });
                  } else {
                    await onChanged("Die Kündigung ist zurückgenommen. Ihr Abonnement läuft weiter.");
                  }
                }}
              >
                {reactivate.pending ? "Einen Moment …" : "Kündigung zurücknehmen"}
              </Button>
            )}
            {(o.status === "past_due" || o.pausedReason === "payment_failed") &&
              o.subscription.hasCustomer && (
                <Button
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
                  {portal.pending ? "Einen Moment …" : "Zahlungsmittel prüfen"}
                </Button>
              )}
            {!o.subscription.exists && (
              <Button
                variant={o.status === "trialing" ? "secondary" : "primary"}
                onClick={() => document.getElementById("plans")?.scrollIntoView({ block: "start" })}
              >
                Tarif wählen
              </Button>
            )}
          </div>
        )}
        <InlineError message={reactivate.error ?? portal.error} />
      </Section>

      <Section id="usage" title="Verbrauch in diesem Monat">
        <p className="text-sm font-semibold text-[var(--color-on-surface)]">{usage.headline}</p>
        {u.metered && u.quota != null && (
          <div className="mt-3">
            <Meter
              value={u.used}
              max={u.quota}
              tone={u.phase === "stopped" ? "critical" : usage.tone === "warning" && u.phase === "plan" ? "warning" : "neutral"}
              label={`${u.used} von ${u.quota} Online-Reservierungen verbraucht`}
            />
          </div>
        )}
        <Muted className="mt-3">{usage.detail}</Muted>
        {showGrace && (
          <div className="mt-4">
            <p className="text-sm text-[var(--color-on-surface)]">
              Kulanz: {u.graceUsed} von {u.grace} kostenlosen Reservierungen genutzt
            </p>
            <div className="mt-2">
              <Meter
                value={u.graceUsed}
                max={u.grace}
                tone={u.phase === "stopped" ? "critical" : "warning"}
                label={`${u.graceUsed} von ${u.grace} Kulanz-Reservierungen genutzt`}
              />
            </div>
          </div>
        )}
        {u.metered && (
          <Muted className="mt-4">
            {QUOTA_RULES_TEXT} Das Kontingent gilt für alle Restaurants Ihrer Organisation zusammen
            und beginnt am {formatDate(u.resetAt)} neu.
          </Muted>
        )}
      </Section>

      <PlansSection overview={o} canManage={canManage && !payLater} preselect={preselect} onChanged={onChanged} />
      <RestaurantsSection overview={o} canManage={canManage} onChanged={() => onChanged()} />
      <PacksSection overview={o} canManage={canManage} />
      <SmsSection overview={o} canManage={canManage} />
      <LoyaltySection overview={o} canManage={canManage} onChanged={onChanged} />
      {!o.exempt && <PaymentSection overview={o} canManage={canManage} />}
      {canManage && o.subscription.exists && !o.subscription.cancelAtPeriodEnd && !o.exempt && (
        <CancelSection overview={o} onChanged={onChanged} />
      )}
    </div>
  );
}
