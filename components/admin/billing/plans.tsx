"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/access-provider";
import {
  FOUNDING_PARTNER_DISCOUNT,
  LOYALTY_ADDON,
  PLANS,
  foundingPartnerPriceCents,
  type PlanId,
} from "@/lib/billing/plans";
import {
  formatAmount,
  formatDate,
  perMonth,
  reservationsPhrase,
  restaurantsPhrase,
  trialRunsOn,
  type BillingOverviewPayload,
  type BillingPlanPayload,
} from "@/lib/billing/page-texts";
import {
  InlineError,
  Muted,
  Section,
  billingRequest,
  useBillingAction,
} from "./shared";

interface PlanChangePreview {
  kind: "upgrade" | "downgrade" | "same";
  from: PlanId;
  to: PlanId;
  dueNowCents: number | null;
  currency: string;
  nextAmountCents: number;
  effectiveAt: string | null;
  restaurantCount: number;
  restaurantLimit: number;
}

/** The oldest restaurants up to the limit, the way the server decides without a choice. */
function defaultKeep(o: BillingOverviewPayload, limit: number): string[] {
  const chosen = o.restaurants.filter((r) => r.keepOnDowngrade).map((r) => r.id);
  if (chosen.length > 0) return chosen.slice(0, limit);
  return o.restaurants.slice(0, limit).map((r) => r.id);
}

function KeepChoice({
  restaurants,
  limit,
  value,
  onChange,
  disabled,
}: {
  restaurants: BillingOverviewPayload["restaurants"];
  limit: number;
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const single = limit === 1;
  return (
    <fieldset className="mt-3" disabled={disabled}>
      <legend className="text-sm font-medium text-[var(--color-on-surface)]">
        {single ? "Dieses Restaurant bleibt online" : `Diese ${limit} Restaurants bleiben online`}
      </legend>
      <div className="mt-2 space-y-1">
        {restaurants.map((r) => {
          const checked = value.includes(r.id);
          const full = !single && !checked && value.length >= limit;
          return (
            <label
              key={r.id}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-md px-2 text-sm text-[var(--color-on-surface)]",
                full ? "opacity-60" : "cursor-pointer hover:bg-[var(--color-surface-container)]",
              )}
            >
              <input
                type={single ? "radio" : "checkbox"}
                name="keep-restaurant"
                className="h-4 w-4 accent-[var(--color-primary)]"
                checked={checked}
                disabled={full}
                onChange={() => {
                  if (single) onChange([r.id]);
                  else onChange(checked ? value.filter((id) => id !== r.id) : [...value, r.id]);
                }}
              />
              <span>{r.name}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// ── Restaurants against the limit ────────────────────────────────────

export function RestaurantsSection({
  overview: o,
  canManage,
  onChanged,
}: {
  overview: BillingOverviewPayload;
  canManage: boolean;
  onChanged: () => Promise<void>;
}) {
  const count = o.restaurants.length;
  const limit = o.plan.restaurantLimit;
  const pending = o.pendingPlan;
  const pendingLimit = pending ? PLANS[pending.id].restaurantLimit : null;
  const mustChoose = pendingLimit != null && count > pendingLimit;
  const [keep, setKeep] = useState<string[]>(() => (mustChoose ? defaultKeep(o, pendingLimit) : []));
  const save = useBillingAction();
  const [saved, setSaved] = useState(false);

  const offline = o.restaurants.filter((r) => r.overPlanLimit);
  // Archived restaurants are not part of the billing overview (they take no
  // place in the plan); the restaurant switcher knows them.
  const hasArchived = useAccess().overview.restaurants.some((r) => r.archived);

  return (
    <Section id="restaurants" title="Restaurants">
      <p className="text-sm text-[var(--color-on-surface)]">
        {o.exempt
          ? `${count} ${count === 1 ? "Restaurant" : "Restaurants"}, ohne Limit.`
          : `${count} von ${limit} ${limit === 1 ? "Restaurant" : "Restaurants"} im Tarif ${o.plan.name}.`}
      </p>
      <ul className="mt-3 space-y-2">
        {o.restaurants.map((r) => (
          <li key={r.id} className="text-sm text-[var(--color-on-surface)]">
            {r.name}
            {r.platformLocked && (
              <span className="text-[var(--color-on-surface-variant)]">
                {" "}
                – von Platzeo gesperrt, zählt weiter zum Tarif
              </span>
            )}
            {r.overPlanLimit && (
              <span className="text-[var(--color-error)]">
                {" "}
                – Online-Reservierung pausiert, weil der Tarif nur {restaurantsPhrase(limit)} umfasst
              </span>
            )}
          </li>
        ))}
      </ul>
      {count === 0 && (
        <Muted>
          {hasArchived
            ? "Alle Restaurants Ihrer Organisation sind archiviert."
            : "Dieser Organisation ist noch kein Restaurant zugeordnet."}
        </Muted>
      )}
      {offline.length > 0 && (
        <Muted className="mt-3">
          Pausierte Restaurants bleiben mit allen Daten erhalten und kommen mit einem höheren Tarif
          sofort zurück.
        </Muted>
      )}

      {mustChoose && pending && pendingLimit != null && (
        <div className="mt-6 rounded-lg bg-[var(--color-surface-container-low)] px-4 py-4">
          <p className="text-sm leading-relaxed text-[var(--color-on-surface)]">
            Ab {formatDate(pending.from)} gilt {PLANS[pending.id].name} mit{" "}
            {restaurantsPhrase(pendingLimit)}. Die übrigen Restaurants werden dann pausiert, nicht
            gelöscht. Ohne Auswahl {pendingLimit === 1 ? "bleibt das älteste" : "bleiben die ältesten"}{" "}
            online.
          </p>
          <KeepChoice
            restaurants={o.restaurants}
            limit={pendingLimit}
            value={keep}
            onChange={(ids) => {
              setKeep(ids);
              setSaved(false);
            }}
            disabled={!canManage || save.pending}
          />
          {canManage && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                disabled={save.pending || keep.length === 0}
                onClick={async () => {
                  const done = await save.run(() =>
                    billingRequest("/api/billing/plan", { method: "PUT", json: { keepRestaurantIds: keep } }),
                  );
                  if (done !== undefined) {
                    setSaved(true);
                    await onChanged();
                  }
                }}
              >
                {save.pending ? "Wird gespeichert …" : "Auswahl speichern"}
              </Button>
              {saved && (
                <span role="status" className="text-sm text-[var(--color-on-surface-variant)]">
                  Gespeichert
                </span>
              )}
            </div>
          )}
          <InlineError message={save.error} />
        </div>
      )}
    </Section>
  );
}

// ── Choose or change the plan ────────────────────────────────────────

export function PlansSection({
  overview: o,
  canManage,
  preselect,
  onChanged,
}: {
  overview: BillingOverviewPayload;
  canManage: boolean;
  /** Plan from `?plan=` (the pricing page). */
  preselect: PlanId | null;
  onChanged: (message?: string) => Promise<void>;
}) {
  const subscribed = o.subscription.exists;
  const current: PlanId | null = subscribed ? o.plan.id : null;
  const sameAsPreselect = !!preselect && subscribed && preselect === o.plan.id && !o.pendingPlan;
  // The plan the visitor chose on the pricing page starts opened.
  const [selected, setSelected] = useState<PlanId | null>(() =>
    preselect && canManage && !sameAsPreselect && !o.exempt ? preselect : null,
  );
  useEffect(() => {
    if (preselect) document.getElementById("plans")?.scrollIntoView({ block: "start" });
  }, [preselect]);

  if (o.exempt) return null;

  const title = subscribed ? "Tarif wechseln" : trialRunsOn(o) ? "Tarife" : "Tarif wählen";
  return (
    <Section id="plans" title={title}>
      {sameAsPreselect && (
        <Muted className="mb-3">Sie nutzen den Tarif {o.plan.name} bereits.</Muted>
      )}
      {o.pendingPlan && !o.subscription.cancelAtPeriodEnd && (
        <p className="mb-3 text-sm leading-relaxed text-[var(--color-on-surface)]">
          Der Wechsel zu {PLANS[o.pendingPlan.id].name} ist für den {formatDate(o.pendingPlan.from)}{" "}
          vorgemerkt. Bis dahin bleibt {o.plan.name} aktiv.
        </p>
      )}
      {o.subscription.cancelAtPeriodEnd && (
        <Muted className="mb-3">
          {/* A downgrade and a cancellation for the same day: only the cancellation happens. */}
          {o.pendingPlan
            ? `Das Abonnement ist gekündigt. Der vorgemerkte Wechsel zu ${PLANS[o.pendingPlan.id].name} findet deshalb nicht statt; er gilt wieder, wenn Sie die Kündigung zurücknehmen. Im Kundenportal steht bis dahin schon ${PLANS[o.pendingPlan.id].name}.`
            : "Das Abonnement ist gekündigt. Um den Tarif zu wechseln, nehmen Sie zuerst die Kündigung zurück."}
        </Muted>
      )}
      <ul className="space-y-1">
        {o.catalogue.plans.map((plan) => (
          <PlanRow
            key={plan.id}
            plan={plan}
            overview={o}
            current={current}
            canManage={canManage && !o.subscription.cancelAtPeriodEnd}
            open={selected === plan.id}
            onOpen={() => setSelected(plan.id)}
            onClose={() => setSelected(null)}
            onChanged={async (message) => {
              setSelected(null);
              await onChanged(message);
            }}
          />
        ))}
      </ul>
      <Muted className="mt-4">
        Alle Funktionen sind in jedem Tarif enthalten. Abgerechnet wird monatlich. Ein höherer Tarif
        gilt sofort, der Restbetrag für den laufenden Zeitraum wird anteilig berechnet. Ein
        niedrigerer Tarif gilt ab dem nächsten Abrechnungszeitraum.
      </Muted>
    </Section>
  );
}

function PlanRow({
  plan,
  overview: o,
  current,
  canManage,
  open,
  onOpen,
  onClose,
  onChanged,
}: {
  plan: BillingPlanPayload;
  overview: BillingOverviewPayload;
  current: PlanId | null;
  canManage: boolean;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChanged: (message?: string) => Promise<void>;
}) {
  const isCurrent = current === plan.id;
  const isPending = o.pendingPlan?.id === plan.id;
  // During the trial no plan is booked, but the organisation is on one: the
  // one picked on the pricing page at signup, or Starter without a pick. The
  // sign-up stores no difference, so the label says what is true of both
  // (BU-011).
  const isNoted = !current && o.status === "trialing" && o.plan.id === plan.id;
  const action = !current
    ? `${plan.name} buchen`
    : isCurrent
      ? o.pendingPlan
        ? `Bei ${plan.name} bleiben`
        : null
      : isPending
        ? null
        : `Zu ${plan.name} wechseln`;
  const note = isCurrent
    ? "Ihr Tarif"
    : isPending
      ? `ab ${formatDate(o.pendingPlan?.from)}`
      : isNoted
        ? "Für Ihre Organisation vorgemerkt"
        : null;

  return (
    <li
      className={cn(
        "-mx-3 rounded-md px-3 py-3 sm:-mx-4 sm:px-4",
        (isCurrent || isNoted || open) && "bg-[var(--color-surface-container-low)]",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm text-[var(--color-on-surface)]">
            <span className="font-display text-base font-semibold">{plan.name}</span>
            <span className="ml-2">{perMonth(plan.priceCents)}</span>
          </p>
          <p className="mt-0.5 text-sm text-[var(--color-on-surface-variant)]">
            {reservationsPhrase(plan.reservationQuota)}, {restaurantsPhrase(plan.restaurantLimit)}
          </p>
        </div>
        {note && <p className="text-sm font-medium text-[var(--color-primary)]">{note}</p>}
        {canManage && action && !open && (
          <Button variant={isNoted ? "primary" : "secondary"} size="sm" onClick={onOpen}>
            {action}
          </Button>
        )}
      </div>
      {open && canManage && (
        <div className="mt-4">
          {!current ? (
            <CheckoutPanel plan={plan} overview={o} onClose={onClose} />
          ) : (
            <ChangePanel key={plan.id} plan={plan} overview={o} onClose={onClose} onChanged={onChanged} />
          )}
        </div>
      )}
    </li>
  );
}

/** No subscription yet: Stripe Checkout for the plan, optionally with the add-on. */
function CheckoutPanel({
  plan,
  overview: o,
  onClose,
}: {
  plan: BillingPlanPayload;
  overview: BillingOverviewPayload;
  onClose: () => void;
}) {
  const [loyalty, setLoyalty] = useState(false);
  const checkout = useBillingAction();
  // A founding partner's plan is 30 % cheaper; the add-on is not (S3PR-03).
  const planCents = o.foundingPartner ? foundingPartnerPriceCents(plan.priceCents) : plan.priceCents;
  const total = planCents + (loyalty ? LOYALTY_ADDON.priceCents : 0);

  return (
    <div>
      <p className="text-sm leading-relaxed text-[var(--color-on-surface)]">
        Sie buchen {plan.name} für {perMonth(total)}
        {o.foundingPartner && ` mit Ihrem Gründungspartner-Rabatt von ${FOUNDING_PARTNER_DISCOUNT} auf den Tarif`}, monatlich kündbar zum Ende des
        Abrechnungszeitraums. Zahlungsmittel und Rechnungsadresse geben Sie im nächsten Schritt bei
        unserem Zahlungsdienstleister Stripe an.
        {o.status === "trialing" &&
          " Das Abonnement beginnt mit der Zahlung, auch wenn die Testphase noch läuft."}
      </p>
      <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[var(--color-on-surface)]">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--color-primary)]"
          checked={loyalty}
          onChange={(e) => setLoyalty(e.target.checked)}
        />
        <span>
          {LOYALTY_ADDON.name} dazubuchen ({perMonth(LOYALTY_ADDON.priceCents)})
        </span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          disabled={checkout.pending}
          onClick={() =>
            checkout.run(async () => {
              const { url } = await billingRequest<{ url: string }>("/api/billing/checkout", {
                json: { plan: plan.id, loyalty },
              });
              window.location.assign(url);
              // Keep the button busy until the browser leaves the page.
              await new Promise(() => undefined);
            })
          }
        >
          {checkout.pending ? "Einen Moment …" : "Weiter zur Zahlung"}
        </Button>
        <Button variant="ghost" disabled={checkout.pending} onClick={onClose}>
          Abbrechen
        </Button>
      </div>
      <InlineError message={checkout.error} />
    </div>
  );
}

/** A subscription exists: what the change costs and when it applies, then confirm. */
function ChangePanel({
  plan,
  overview: o,
  onClose,
  onChanged,
}: {
  plan: BillingPlanPayload;
  overview: BillingOverviewPayload;
  onClose: () => void;
  onChanged: (message?: string) => Promise<void>;
}) {
  const [preview, setPreview] = useState<PlanChangePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [keep, setKeep] = useState<string[]>(() => defaultKeep(o, plan.restaurantLimit));
  const change = useBillingAction();

  useEffect(() => {
    let cancelled = false;
    billingRequest<PlanChangePreview>("/api/billing/plan/preview", { json: { plan: plan.id } })
      .then((p) => !cancelled && setPreview(p))
      .catch((err: Error) => !cancelled && setPreviewError(err.message));
    return () => {
      cancelled = true;
    };
  }, [plan.id]);

  if (previewError) {
    return (
      <div>
        <InlineError message={previewError} />
        <div className="mt-3">
          <Button variant="ghost" onClick={onClose}>
            Schließen
          </Button>
        </div>
      </div>
    );
  }
  if (!preview) return <Muted>Der Wechsel wird berechnet …</Muted>;

  const needsChoice = preview.kind === "downgrade" && preview.restaurantCount > preview.restaurantLimit;
  const body =
    preview.kind === "upgrade" ? (
      <>
        Heute {preview.dueNowCents != null && preview.dueNowCents > 0 ? "werden" : "wird"}{" "}
        <strong className="font-semibold">
          {formatAmount(preview.dueNowCents ?? 0, preview.currency)}
        </strong>{" "}
        abgebucht, anteilig für den Rest des laufenden Abrechnungszeitraums.
        {preview.effectiveAt
          ? ` Ab ${formatDate(preview.effectiveAt)} kostet der Tarif ${perMonth(preview.nextAmountCents)}`
          : ` Danach kostet der Tarif ${perMonth(preview.nextAmountCents)}`}{" "}
        {plan.name} gilt sofort: {reservationsPhrase(plan.reservationQuota)},{" "}
        {restaurantsPhrase(plan.restaurantLimit)}.
      </>
    ) : preview.kind === "downgrade" ? (
      <>
        {plan.name} gilt ab{" "}
        <strong className="font-semibold">{formatDate(preview.effectiveAt) || "dem nächsten Abrechnungszeitraum"}</strong>
        . Bis dahin bleibt {PLANS[preview.from].name} mit allen Leistungen aktiv, und es wird nichts
        erstattet. Danach: {reservationsPhrase(plan.reservationQuota)},{" "}
        {restaurantsPhrase(plan.restaurantLimit)}, {perMonth(preview.nextAmountCents)}
        {needsChoice &&
          ` Sie haben ${preview.restaurantCount} Restaurants; die übrigen werden pausiert, nicht gelöscht, und kommen mit einem höheren Tarif zurück.`}
      </>
    ) : (
      <>
        Der vorgemerkte Wechsel wird zurückgenommen. {plan.name} bleibt Ihr Tarif für{" "}
        {perMonth(preview.nextAmountCents)}
      </>
    );

  const confirmLabel =
    preview.kind === "upgrade"
      ? `Jetzt zu ${plan.name} wechseln`
      : preview.kind === "downgrade"
        ? "Wechsel vormerken"
        : "Wechsel zurücknehmen";
  const doneMessage =
    preview.kind === "upgrade"
      ? `Ihr Tarif ist jetzt ${plan.name}.`
      : preview.kind === "downgrade"
        ? `Der Wechsel zu ${plan.name} ist vorgemerkt.`
        : `Der Wechsel wurde zurückgenommen. Ihr Tarif bleibt ${plan.name}.`;

  return (
    <div>
      <p className="text-sm leading-relaxed text-[var(--color-on-surface)]">{body}</p>
      {needsChoice && (
        <KeepChoice
          restaurants={o.restaurants}
          limit={preview.restaurantLimit}
          value={keep}
          onChange={setKeep}
          disabled={change.pending}
        />
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          disabled={change.pending || (needsChoice && keep.length === 0)}
          onClick={async () => {
            const done = await change.run(() =>
              billingRequest("/api/billing/plan", {
                json: { plan: plan.id, ...(needsChoice ? { keepRestaurantIds: keep } : {}) },
              }),
            );
            if (done !== undefined) await onChanged(doneMessage);
          }}
        >
          {change.pending ? "Einen Moment …" : confirmLabel}
        </Button>
        <Button variant="ghost" disabled={change.pending} onClick={onClose}>
          Abbrechen
        </Button>
      </div>
      <InlineError message={change.error} />
    </div>
  );
}
