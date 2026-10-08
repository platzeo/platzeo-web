import { type NextRequest } from "next/server";
import { fieldErrors } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { organisations, platformPlanEnum, restaurants, users } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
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

  const result = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      plan: organisations.plan,
      billingEmail: organisations.billingEmail,
      createdAt: organisations.createdAt,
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

  return Response.json(result);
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

  const [org] = await db
    .insert(organisations)
    .values({
      name: parsed.data.name,
      billingEmail: parsed.data.billingEmail,
      plan: parsed.data.plan ?? "starter",
    })
    .returning();

  await recordEvent(ctx, {
    action: "platform.organisation.created",
    restaurantId: null,
    organisationId: org.id,
    entity: { type: "organisation", id: org.id, label: org.name },
    changes: [...change("plan", null, planLabel(org.plan)), ...touched({}, org, ["billingEmail"])],
  });

  return Response.json(org, { status: 201 });
}
