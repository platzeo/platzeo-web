import { z } from "zod";
import { readJson, validationError } from "@/lib/api-errors";
import { billingErrorResponse } from "@/lib/billing/errors";
import { accountView, dashboardLink, disconnectAccount, onboardingLink, setSmallBusiness } from "@/lib/payments/account";
import { paymentsUnavailable } from "@/lib/payments/config";
import { authorize, forbidden } from "@/lib/permissions/authorize";

/**
 * The Stripe account guests pay to. It belongs to the caller's own
 * organisation, which is the legal entity behind all its restaurants; there
 * is no id in the request on purpose. The owner of one restaurant does not
 * get here.
 *
 *   GET                          { state, line, canDisconnect, smallBusiness }
 *   POST { action: "setup" }     { url }  a page at Stripe to enter what is missing
 *   POST { action: "dashboard" } { url }  payouts and bank account at Stripe
 *   PUT { smallBusiness }        the seller charges no VAT (§ 19 UStG); for what is sold from now on
 *   DELETE                       refused while payments are open
 */
const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET() {
  const ctx = await authorize("org.payments.manage");
  if (ctx instanceof Response) return ctx;
  if (!ctx.orgId) return forbidden("org.payments.manage");
  const unavailable = paymentsUnavailable();
  if (unavailable) return unavailable;
  try {
    return Response.json(await accountView(ctx.orgId), NO_STORE);
  } catch (err) {
    return billingErrorResponse(err);
  }
}

const postSchema = z.object({ action: z.enum(["setup", "dashboard"], "Diese Aktion gibt es nicht.") });

export async function POST(request: Request) {
  const ctx = await authorize("org.payments.manage");
  if (ctx instanceof Response) return ctx;
  if (!ctx.orgId) return forbidden("org.payments.manage");
  const unavailable = paymentsUnavailable();
  if (unavailable) return unavailable;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const url =
      parsed.data.action === "setup"
        ? await onboardingLink({ by: ctx, orgId: ctx.orgId, ownerEmail: ctx.user.email })
        : await dashboardLink(ctx.orgId);
    return Response.json({ url }, NO_STORE);
  } catch (err) {
    return billingErrorResponse(err);
  }
}

const putSchema = z.object({ smallBusiness: z.boolean("Bitte geben Sie an, ob Sie Kleinunternehmer sind.") });

export async function PUT(request: Request) {
  const ctx = await authorize("org.payments.manage");
  if (ctx instanceof Response) return ctx;
  if (!ctx.orgId) return forbidden("org.payments.manage");
  const unavailable = paymentsUnavailable();
  if (unavailable) return unavailable;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  await setSmallBusiness({ by: ctx, orgId: ctx.orgId, smallBusiness: parsed.data.smallBusiness });
  return Response.json({ success: true });
}

export async function DELETE() {
  const ctx = await authorize("org.payments.manage");
  if (ctx instanceof Response) return ctx;
  if (!ctx.orgId) return forbidden("org.payments.manage");
  const unavailable = paymentsUnavailable();
  if (unavailable) return unavailable;
  try {
    await disconnectAccount({ by: ctx, orgId: ctx.orgId });
    return Response.json({ success: true });
  } catch (err) {
    return billingErrorResponse(err);
  }
}
