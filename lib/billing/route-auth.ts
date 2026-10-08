/**
 * Who may call the billing routes (decision B14): the restaurant owner and
 * the organisation owner, in a browser session. Nobody else may start a
 * checkout, change the plan or open the Stripe portal: not managers, not
 * staff-app tokens, not a platform admin acting for a customer.
 *
 * This is the one place the billing routes touch the auth helpers, so the
 * switch to the permission system (`billing.read` / `billing.manage`) is a
 * change in this file only.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurants } from "@/lib/db/schema";
import {
  isStaffDeviceIdentity,
  requireRestaurantAuth,
  type SessionUser,
} from "@/lib/api-auth";
import { stripeConfigured } from "@/lib/stripe";
import { billingErrorResponse } from "./errors";

/** Roles that may manage billing. */
export const BILLING_MANAGE_ROLES: ReadonlySet<string> = new Set(["restaurant_owner", "org_owner"]);
/** Roles that may see the full billing overview. Platform admins may look, not act. */
export const BILLING_READ_ROLES: ReadonlySet<string> = new Set([
  "restaurant_owner",
  "org_owner",
  "platform_admin",
]);

export interface BillingAuth {
  user: SessionUser;
  restaurantId: string;
  orgId: string;
  /** May see amounts, invoices and the ledger. */
  canRead: boolean;
  /** May change anything. */
  canManage: boolean;
}

const forbidden = () => Response.json({ error: "Forbidden" }, { status: 403 });

/**
 * `manage`: owner roles only. `read`: owner roles and platform admins.
 * `summary`: every signed-in member of the restaurant (the admin banner
 * needs to know that booking is paused); the route then leaves out
 * everything that is not theirs to see.
 */
export async function requireBillingAuth(
  mode: "manage" | "read" | "summary",
): Promise<[BillingAuth, null] | [null, Response]> {
  // Reachable in every billing state: a paused or cancelled organisation must
  // be able to pay. Only a platform lock keeps a tenant out.
  const [user, restaurantId, errorRes] = await requireRestaurantAuth({ allowExpiredTrial: true });
  if (!user) return [null, errorRes!];

  const device = isStaffDeviceIdentity(user);
  const canManage = !device && BILLING_MANAGE_ROLES.has(user.role);
  const canRead = !device && BILLING_READ_ROLES.has(user.role);
  if (mode === "manage" && !canManage) return [null, forbidden()];
  if (mode === "read" && !canRead) return [null, forbidden()];

  const [restaurant] = await db
    .select({ orgId: restaurants.orgId })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  if (!restaurant?.orgId) {
    return [
      null,
      Response.json(
        { error: "Diesem Restaurant ist keine Organisation zugeordnet.", code: "no_organisation" },
        { status: 409 },
      ),
    ];
  }
  return [{ user, restaurantId, orgId: restaurant.orgId, canRead, canManage }, null];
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
