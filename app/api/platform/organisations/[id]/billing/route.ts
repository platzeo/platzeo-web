import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { apiError, fieldErrors } from "@/lib/api-errors";
import { resolveBillingState } from "@/lib/billing/state";
import { change, recordEvent } from "@/lib/events";
import { billingChanges, restaurantsOverLimit } from "@/lib/events/billing";
import { adjustCredits, listCreditLedger } from "@/lib/billing/credits";
import { setBillingExempt, setTrialEnd } from "@/lib/billing/organisation";
import { billingSummary } from "@/lib/billing/overview";
import { setFoundingPartnerDiscount } from "@/lib/billing/checkout";
import { billingErrorResponse, stripeUnavailableResponse } from "@/lib/billing/route-auth";
import { getStripe } from "@/lib/stripe";

type Params = { params: Promise<{ id: string }> };

const ORG_NOT_FOUND = "Organisation nicht gefunden";

/** What the platform sees of an organisation's billing: state and ledger. */
async function describe(orgId: string) {
  const view = await billingSummary(orgId);
  if (!view) return null;
  const { state } = view;
  return {
    orgId,
    summary: view.summary,
    plan: state.plan.id,
    storedStatus: state.storedStatus,
    exempt: state.exempt,
    foundingPartner: state.foundingPartner,
    trialEndsAt: state.trialEndsAt?.toISOString() ?? null,
    hasLiveSubscription: state.hasLiveSubscription,
    packCredits: state.packCredits,
    ledger: await listCreditLedger(orgId, 50),
  };
}

/**
 * GET /api/platform/organisations/[id]/billing
 * Billing state of one organisation for the platform area.
 */
export async function GET(_request: Request, { params }: Params) {
  const ctx = await authorize("platform.billing.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const view = isUuid(id) ? await describe(id) : null;
  if (!view) return notFound(ORG_NOT_FOUND);
  return Response.json(view);
}

const patchSchema = z
  .object({
    /** Billing-exempt: no charge, no quota, never paused (decision B15). */
    exempt: z.boolean().optional(),
    /**
     * Founding partner: 30 % off the plan for as long as the subscription
     * runs (S3PR-03). A running subscription gets or loses the coupon in
     * the same request, from its next invoice.
     */
    foundingPartner: z.boolean("Bitte geben Sie an, ob die Organisation Gründungspartner ist.").optional(),
    /**
     * New end of the trial; a trial that already ran out comes back. Only
     * for an organisation that is on its trial. `null` removes a date that
     * was left on an organisation which is not (it has no effect there).
     */
    trialEndsAt: z
      .string("Bitte geben Sie das Ende der Testphase als Datum mit Uhrzeit an.")
      .datetime({ offset: true, message: "Bitte geben Sie das Ende der Testphase als Datum mit Uhrzeit an, zum Beispiel 2026-12-01T22:59:59Z." })
      .nullable()
      .optional(),
    /** Manual change of the pack-credit balance, with the reason. */
    credits: z
      .object({
        delta: z
          .number("Bitte geben Sie die Änderung als ganze Zahl an.")
          .int("Bitte geben Sie die Änderung als ganze Zahl an.")
          .min(-100_000, "Die Änderung darf höchstens 100.000 Reservierungen umfassen.")
          .max(100_000, "Die Änderung darf höchstens 100.000 Reservierungen umfassen.")
          .refine((n) => n !== 0, "Die Änderung darf nicht 0 sein."),
        note: z
          .string("Bitte geben Sie einen Grund an.")
          .trim()
          .min(3, "Bitte geben Sie einen Grund an.")
          .max(500, "Der Grund darf höchstens 500 Zeichen lang sein."),
      })
      .optional(),
  })
  .refine(
    (d) =>
      d.exempt !== undefined ||
      d.foundingPartner !== undefined ||
      d.trialEndsAt !== undefined ||
      d.credits !== undefined,
    {
      message: "Es wurde nichts geändert.",
    },
  );

/**
 * PATCH /api/platform/organisations/[id]/billing
 * Body: `{ exempt?, foundingPartner?, trialEndsAt?, credits?: { delta, note } }`,
 * any combination. The switches a platform admin has over an organisation's
 * billing; all of them run in one transaction, and a refusal changes nothing.
 *
 *  - `exempt: true` is refused while the organisation has a running
 *    subscription (409 EXEMPT_NEEDS_NO_SUBSCRIPTION): the owner would read
 *    "no costs" while Stripe keeps charging. Nothing here calls Stripe; the
 *    check is on the stored state.
 *  - `trialEndsAt` is refused for an organisation that is not on its trial
 *    (409 TRIAL_NOT_APPLICABLE).
 *  - The note of a credit change is shown to the owner in the credit ledger.
 *    Taking credits from a balance of 0 is refused (409 CREDITS_ALREADY_ZERO);
 *    more than the balance holds takes what is there.
 *  - Ending the exemption never shortens a trial end that lies further out
 *    than the fresh 14 days.
 *  - `foundingPartner` changes the running subscription at Stripe first
 *    (coupon on or off, from the next invoice) and is refused with 503
 *    `stripe_not_configured` when that cannot be done; a Stripe refusal
 *    (502) leaves the flag as it was. Without a running subscription only
 *    the flag changes and the next checkout applies the coupon.
 */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await authorize("platform.billing.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(ORG_NOT_FOUND);
  // Whether the organisation exists comes before what the body says: an
  // unknown id used to answer 400 "Es wurde nichts geändert." for a body
  // the schema did not like (S2AC-1).
  const [known] = await db.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, id)).limit(1);
  if (!known) return notFound(ORG_NOT_FOUND);

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    // German sentences also where the validator would write its own English.
    const errors = fieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors, code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }
  const data = parsed.data;
  const trialEndsAt = data.trialEndsAt ? new Date(data.trialEndsAt) : null;

  // The founding-partner coupon on a running subscription: at Stripe first,
  // so the flag never claims a discount the subscription does not have.
  let subscriptionChanged = false;
  if (data.foundingPartner !== undefined) {
    const [current] = await db.select().from(organisations).where(eq(organisations.id, id)).limit(1);
    if (!current) return notFound(ORG_NOT_FOUND);
    if (current.foundingPartner !== data.foundingPartner && resolveBillingState(current).hasLiveSubscription) {
      const unavailable = stripeUnavailableResponse();
      if (unavailable) return unavailable;
      try {
        ({ subscriptionChanged } = await setFoundingPartnerDiscount(getStripe(), {
          orgId: id,
          enabled: data.foundingPartner,
        }));
      } catch (err) {
        return billingErrorResponse(err);
      }
    }
  }
  if (trialEndsAt && trialEndsAt.getTime() <= Date.now()) {
    return Response.json(
      { error: "Das Ende der Testphase muss in der Zukunft liegen.", code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }

  const found = await db.transaction(async (tx) => {
    // The state before, for the checks and the audit entry. Locked, so the
    // checks hold until the changes are written.
    const [before] = await tx.select().from(organisations).where(eq(organisations.id, id)).for("update");
    if (!before) return false;
    const state = resolveBillingState(before);

    // An exemption next to a running subscription would tell the owner
    // "no costs" while the subscription keeps charging. It has to end first.
    if (data.exempt === true && !before.billingExempt && state.hasLiveSubscription) {
      return "subscription" as const;
    }
    // A trial end belongs to an organisation on its trial (running, or run
    // out without a subscription). Anywhere else the date does nothing and
    // nobody could take it away again.
    const onTrial =
      !state.hasLiveSubscription && (state.status === "trialing" || state.pausedReason === "trial_expired");
    if (trialEndsAt && !onTrial) return "no_trial" as const;
    // Removing the date: refused where it counts. While the organisation is
    // exempt (and stays so) the date has no effect, and ending the exemption
    // sets one again.
    const exemptAfter = data.exempt ?? before.billingExempt;
    const trialAfter = onTrial || (before.billingExempt && !exemptAfter && !state.hasLiveSubscription);
    if (data.trialEndsAt === null && trialAfter && !exemptAfter) return "trial_needs_end" as const;
    // Nothing to take away: the row in the ledger would read "-0" (S2PA-1).
    if (data.credits && data.credits.delta < 0 && before.packCredits <= 0) return "no_credits" as const;

    const overBefore = await restaurantsOverLimit(tx, id);
    // setBillingExempt with the current value is a no-op that tells us
    // whether the organisation exists, and takes the row lock for the rest.
    if (data.exempt !== undefined) {
      if (!(await setBillingExempt(tx, id, data.exempt))) return false;
    }
    if (data.foundingPartner !== undefined && data.foundingPartner !== before.foundingPartner) {
      await tx
        .update(organisations)
        .set({ foundingPartner: data.foundingPartner, updatedAt: new Date() })
        .where(eq(organisations.id, id));
    }
    if (trialEndsAt) await setTrialEnd(tx, id, trialEndsAt);
    // A date left over on an organisation that is not on its trial.
    if (data.trialEndsAt === null) {
      await tx.update(organisations).set({ trialEndsAt: null, updatedAt: new Date() }).where(eq(organisations.id, id));
    }
    if (data.credits) {
      try {
        await adjustCredits(tx, {
          orgId: id,
          delta: data.credits.delta,
          note: data.credits.note,
          createdBy: ctx.user.id,
        });
      } catch (err) {
        // changeCredits throws when the organisation does not exist.
        if (err instanceof Error && /not found/.test(err.message)) return false;
        throw err;
      }
    }
    const [after] = await tx.select().from(organisations).where(eq(organisations.id, id)).limit(1);
    if (after) {
      // One entry for the whole request; nothing when nothing changed.
      await recordEvent(
        ctx,
        {
          action: "platform.billing.updated",
          restaurantId: null,
          organisationId: id,
          entity: { type: "organisation", id, label: after.name },
          changes: [
            ...billingChanges(before, after, {
              before: overBefore,
              after: await restaurantsOverLimit(tx, id),
            }),
            ...change("foundingPartner", before.foundingPartner, after.foundingPartner),
            // Whether the running subscription got or lost the coupon as well.
            ...(subscriptionChanged
              ? change(
                  "foundingPartnerDiscount",
                  null,
                  after.foundingPartner ? "auf das laufende Abonnement gesetzt" : "vom laufenden Abonnement genommen",
                )
              : []),
            ...change("packCredits", before.packCredits, after.packCredits),
            // The reason, as the owner reads it in the ledger.
            ...(data.credits && before.packCredits !== after.packCredits
              ? change("creditNote", null, data.credits.note)
              : []),
          ],
        },
        tx,
      );
    }
    return true;
  });

  if (found === "subscription") return apiError("EXEMPT_NEEDS_NO_SUBSCRIPTION");
  if (found === "no_trial") return apiError("TRIAL_NOT_APPLICABLE");
  if (found === "no_credits") {
    const error = "Das Guthaben ist bereits 0. Es gibt nichts abzuziehen.";
    return Response.json({ error, code: "CREDITS_ALREADY_ZERO", errors: { credits: error } }, { status: 409 });
  }
  if (found === "trial_needs_end") {
    return Response.json(
      {
        error: "Eine laufende Testphase braucht ein Ende. Bitte geben Sie ein Datum an.",
        code: "VALIDATION_FAILED",
        errors: { trialEndsAt: "Eine laufende Testphase braucht ein Ende. Bitte geben Sie ein Datum an." },
      },
      { status: 400 },
    );
  }
  const view = found ? await describe(id) : null;
  if (!view) return notFound(ORG_NOT_FOUND);

  return Response.json(view);
}
