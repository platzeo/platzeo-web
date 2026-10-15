import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { organisations, platformPlanEnum, reservationUsage, restaurants, users } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { createTrialOrganisation } from "@/lib/billing/organisation";
import { causeOf } from "@/lib/billing/status-log";
import { isLiveSubscriptionStatus } from "@/lib/billing/state";
import { billingPeriodFor, formatPeriod } from "@/lib/billing/time";
import { authorize } from "@/lib/permissions/authorize";
import { z } from "zod";
import { change, recordEvent, touched } from "@/lib/events";
import { planLabel } from "@/lib/events/billing";

// Only the fields this route writes. Billing columns of the organisation are
// changed by the billing code, never from here.
const organisationCreateSchema = z.object({
  name: z
    .string("Bitte geben Sie einen Namen an.")
    .trim()
    .min(1, "Bitte geben Sie einen Namen an.")
    .max(255, "Der Name darf höchstens 255 Zeichen lang sein."),
  plan: z.enum(platformPlanEnum.enumValues, "Bitte wählen Sie einen gültigen Tarif.").optional(),
  billingEmail: z
    .string("Bitte geben Sie eine Rechnungs-E-Mail-Adresse an.")
    .trim()
    .max(255, "Die E-Mail-Adresse darf höchstens 255 Zeichen lang sein.")
    .email("Bitte geben Sie eine gültige Rechnungs-E-Mail-Adresse an."),
});

function invalid(error: z.ZodError): Response {
  const errors = fieldErrors(error);
  return Response.json(
    { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors, code: "VALIDATION_FAILED" },
    { status: 400 },
  );
}

// With org.read the caller sees only their own organisation.
export async function GET() {
  const ctx = await authorize(["platform.organisations.read", "org.read"]);
  if (ctx instanceof Response) return ctx;

  const period = billingPeriodFor(new Date());
  const rows = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      plan: organisations.plan,
      billingEmail: organisations.billingEmail,
      createdAt: organisations.createdAt,
      // Founding partner: 30 % off the plan (S3PR-03); the dialog switches it.
      foundingPartner: organisations.foundingPartner,
      stripeSubscriptionId: organisations.stripeSubscriptionId,
      stripeSubscriptionStatus: organisations.stripeSubscriptionStatus,
      // Online reservations counted against the plan in the current month,
      // over all restaurants of the organisation: the number the overview
      // and the billing page show.
      countedThisMonth: sql<number>`(
        select count(*)::int from ${reservationUsage}
        where ${reservationUsage.orgId} = "organisations"."id"
          and ${reservationUsage.period} = ${period}
          and ${reservationUsage.releasedAt} is null
      )`,
      // The outer table is written out: in a select from one table Drizzle
      // drops the table name of every column in such a fragment, which turned
      // this into "org_id = id" inside the subquery and counted nothing.
      // Restaurants that take a place in the plan; archived ones are counted apart.
      restaurantCount: sql<number>`(select count(*)::int from ${restaurants} where ${restaurants.orgId} = "organisations"."id" and ${restaurants.status} <> 'archived')`,
      archivedCount: sql<number>`(select count(*)::int from ${restaurants} where ${restaurants.orgId} = "organisations"."id" and ${restaurants.status} = 'archived')`,
      // Accounts that own the organisation (decision B18). Zero means nobody
      // can add a restaurant or open the organisation's overview.
      ownerCount: sql<number>`(select count(*)::int from ${users} where ${users.orgId} = "organisations"."id" and ${users.role} = 'org_owner')`,
    })
    .from(organisations)
    .where(ctx.orgId !== null ? eq(organisations.id, ctx.orgId) : undefined)
    .orderBy(organisations.name);

  const periodLabel = formatPeriod(period);
  return Response.json(
    rows.map(({ stripeSubscriptionId, stripeSubscriptionStatus, ...org }) => ({
      ...org,
      periodLabel,
      // With a running subscription the plan follows Stripe and the
      // organisation cannot be deleted or exempted; the pages say so
      // instead of offering what the server refuses.
      hasLiveSubscription: !!stripeSubscriptionId && isLiveSubscriptionStatus(stripeSubscriptionStatus),
    })),
  );
}

export async function POST(request: NextRequest) {
  const ctx = await authorize("platform.organisations.manage");
  if (ctx instanceof Response) return ctx;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage", code: "INVALID_JSON" }, { status: 400 });
  }

  const parsed = organisationCreateSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error);

  // Like every new organisation it starts on the 14-day trial, which ends
  // at 23:59 Europe/Berlin on day 14 (decision B7), not at the minute it was
  // created.
  const org = await db.transaction(async (tx) => {
    const created = await createTrialOrganisation(tx, {
      name: parsed.data.name,
      billingEmail: parsed.data.billingEmail,
      plan: parsed.data.plan,
      cause: causeOf(ctx),
    });
    await recordEvent(
      ctx,
      {
        action: "platform.organisation.created",
        restaurantId: null,
        organisationId: created.id,
        entity: { type: "organisation", id: created.id, label: created.name },
        changes: [...change("plan", null, planLabel(created.plan)), ...touched({}, created, ["billingEmail"])],
      },
      tx,
    );
    return created;
  });

  return Response.json(org, { status: 201 });
}
