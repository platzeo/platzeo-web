/**
 * Security-relevant events of the permission system: who entered which
 * restaurant, who changed whose access.
 *
 * These go to the audit log through the event pipeline (lib/events). New
 * code should call `recordEvent(ctx, …)` from "@/lib/events" directly: it
 * knows the actor from the authorize() context. This function stays for
 * callers that only have a user id; it looks the name up and never throws.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events/record";
import { ACTIONS, type AuditAction } from "@/lib/events/catalogue";

export type AccessEvent = {
  /** An action key of lib/events/catalogue.ts, e.g. "access.entered". */
  action: string;
  actorUserId: string;
  restaurantId?: string | null;
  targetUserId?: string | null;
  detail?: Record<string, unknown>;
};

/** Older call sites used their own names for the same things. */
const LEGACY_ACTIONS: Record<string, AuditAction> = {
  "platform.enter": "access.entered",
  "platform.leave": "access.left",
  "team.remove": "team.member.removed",
  "team.role": "team.member.role_changed",
  "membership.remove": "platform.membership.removed",
  "membership.role": "platform.membership.changed",
  "billing.replay": "platform.billing.replayed",
  "billing.update": "platform.billing.updated",
};

export function recordAccessEvent(event: AccessEvent): void {
  const action: AuditAction | undefined =
    event.action in ACTIONS ? (event.action as AuditAction) : LEGACY_ACTIONS[event.action];
  if (!action) {
    console.warn(`[audit] unknown action "${event.action}" was not recorded`);
    return;
  }
  void (async () => {
    try {
      const [actor] = await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
        .from(users)
        .where(eq(users.id, event.actorUserId))
        .limit(1);
      await recordEvent(actor ? { user: actor } : { unknown: true }, {
        action,
        restaurantId: event.restaurantId ?? null,
        ...(event.targetUserId ? { entity: { type: "user", id: event.targetUserId } } : {}),
      });
    } catch (err) {
      console.error("[audit] could not record access event:", err);
    }
  })();
}
