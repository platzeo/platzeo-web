/**
 * Security-relevant events of the permission system: who entered which
 * restaurant, who changed whose access.
 *
 * There is no audit table yet (migration 0046 is reserved for it). Until it
 * exists these events go to the server log as one JSON line each, so they
 * can be found and later replayed. When the audit log lands, write to it
 * here; the callers do not change.
 */
export type AccessEvent = {
  /** What happened, e.g. "platform.enter", "team.remove". */
  action: string;
  actorUserId: string;
  restaurantId?: string | null;
  targetUserId?: string | null;
  detail?: Record<string, unknown>;
};

export function recordAccessEvent(event: AccessEvent): void {
  console.info(`[audit] ${JSON.stringify({ at: new Date().toISOString(), ...event })}`);
}
