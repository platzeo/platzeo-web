import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { isUuid } from "@/lib/permissions/access";
import { change, recordEvent } from "@/lib/events";
import { billingChanges, restaurantsOverLimit } from "@/lib/events/billing";
import { adjustCredits, listCreditLedger } from "@/lib/billing/credits";
import { setBillingExempt, setTrialEnd } from "@/lib/billing/organisation";
import { billingSummary } from "@/lib/billing/overview";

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
    /** New end of the trial; a trial that already ran out comes back. */
    trialEndsAt: z.string().datetime({ offset: true }).optional(),
    /** Manual change of the pack-credit balance, with the reason. */
    credits: z
      .object({
        delta: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, "delta darf nicht 0 sein"),
        note: z.string().trim().min(3, "Bitte geben Sie einen Grund an").max(500),
      })
      .optional(),
  })
  .refine((d) => d.exempt !== undefined || d.trialEndsAt !== undefined || d.credits !== undefined, {
    message: "Keine Änderungen",
  });

/**
 * PATCH /api/platform/organisations/[id]/billing
 * Body: `{ exempt?, trialEndsAt?, credits?: { delta, note } }`, any
 * combination. The switches a platform admin has over an organisation's
 * billing; all of them run in one transaction.
 */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await authorize("platform.billing.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound(ORG_NOT_FOUND);

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe", code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }
  const data = parsed.data;
  const trialEndsAt = data.trialEndsAt ? new Date(data.trialEndsAt) : null;
  if (trialEndsAt && trialEndsAt.getTime() <= Date.now()) {
    return Response.json(
      { error: "Das Ende der Testphase muss in der Zukunft liegen.", code: "VALIDATION_FAILED" },
      { status: 400 },
    );
  }

  const found = await db.transaction(async (tx) => {
    // The state before, for the audit entry.
    const [before] = await tx.select().from(organisations).where(eq(organisations.id, id)).limit(1);
    const overBefore = before ? await restaurantsOverLimit(tx, id) : [];
    // setBillingExempt with the current value is a no-op that tells us
    // whether the organisation exists, and takes the row lock for the rest.
    if (data.exempt !== undefined) {
      if (!(await setBillingExempt(tx, id, data.exempt))) return false;
    }
    if (trialEndsAt) await setTrialEnd(tx, id, trialEndsAt);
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
    const [after] = before
      ? await tx.select().from(organisations).where(eq(organisations.id, id)).limit(1)
      : [];
    if (before && after) {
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
            ...change("packCredits", before.packCredits, after.packCredits),
          ],
        },
        tx,
      );
    }
    return true;
  });

  const view = found ? await describe(id) : null;
  if (!view) return notFound(ORG_NOT_FOUND);

  return Response.json(view);
}
