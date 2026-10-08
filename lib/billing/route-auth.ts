/**
 * Who may call the billing routes (decision B14): whoever holds
 * `billing.manage` in the active restaurant. Among the built-in roles that is
 * the restaurant owner and the organisation owner. Managers, staff-app
 * devices and a platform admin acting inside a customer's restaurant do not
 * hold it, so they cannot start a checkout, change the plan or open the
 * Stripe portal. `billing.read` (owner, organisation owner, accountant,
 * platform staff inside the restaurant) shows amounts, invoices and the
 * ledger.
 *
 * This is the one place the billing routes touch access control. It goes
 * through `authorize()` like every other route: identity, active restaurant,
 * the role of the membership there, custom roles and the platform lock are
 * resolved in lib/permissions.
 */
import { authorize, type RestaurantContext } from "@/lib/permissions/authorize";
import type { RestaurantPermission } from "@/lib/permissions/catalogue";
import { stripeConfigured } from "@/lib/stripe";
import { billingErrorResponse } from "./errors";

export interface BillingAuth {
  user: { id: string; email: string; firstName: string; lastName: string };
  restaurantId: string;
  orgId: string;
  /** May see amounts, invoices and the ledger (`billing.read`). */
  canRead: boolean;
  /** May change anything (`billing.manage`). */
  canManage: boolean;
  /** The context authorize() returned: who acts, for `recordEvent(auth.ctx, …)`. */
  ctx: RestaurantContext;
}

const PERMISSION_FOR_MODE: Record<"manage" | "read" | "summary", RestaurantPermission> = {
  manage: "billing.manage",
  read: "billing.read",
  // What every member of a restaurant holds, on a device too: the admin
  // banner and the staff app need to know that booking is paused.
  summary: "settings.read",
};

/**
 * `manage`: needs `billing.manage`. `read`: needs `billing.read`.
 * `summary`: every member of the restaurant; the route then leaves out
 * everything `canRead` does not cover.
 *
 * Reachable in every billing state: a paused or cancelled organisation must
 * be able to pay. Only a platform lock keeps a tenant out (403
 * `TENANT_LOCKED` from the helper).
 */
export async function requireBillingAuth(
  mode: "manage" | "read" | "summary",
): Promise<[BillingAuth, null] | [null, Response]> {
  const ctx = await authorize(PERMISSION_FOR_MODE[mode]);
  if (ctx instanceof Response) return [null, ctx];

  if (!ctx.organisationId) {
    return [
      null,
      Response.json(
        { error: "Diesem Restaurant ist keine Organisation zugeordnet.", code: "no_organisation" },
        { status: 409 },
      ),
    ];
  }
  return [
    {
      user: {
        id: ctx.user.id,
        email: ctx.user.email,
        firstName: ctx.user.firstName,
        lastName: ctx.user.lastName,
      },
      restaurantId: ctx.restaurantId,
      orgId: ctx.organisationId,
      canRead: ctx.can("billing.read"),
      canManage: ctx.can("billing.manage"),
      ctx,
    },
    null,
  ];
}

/** 503 when no Stripe key is configured, so a route never throws on `getStripe()`. */
export function stripeUnavailableResponse(): Response | null {
  if (stripeConfigured()) return null;
  return Response.json(
    {
      error: "Die Zahlungsabwicklung ist derzeit nicht verfügbar. Bitte versuchen Sie es später erneut.",
      code: "stripe_not_configured",
    },
    { status: 503 },
  );
}

/** Parse a JSON object body; anything else becomes an empty object. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export { billingErrorResponse };
