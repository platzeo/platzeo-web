/**
 * `Idempotency-Key` of the public API: the same create sent twice books once.
 *
 * The first request claims the key and makes the reservation; its id is noted
 * in the same transaction, so there is never one without the other. A repeat with the same body is answered with that reservation as it is
 * now. A request that failed made nothing and gives the key back, so it can
 * be sent again. Only the id is kept, no guest data; the key and the body are
 * stored as hashes, for a day (`pruneApiIdempotencyKeys`, nightly cron).
 */
import { createHash } from "crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiIdempotencyKeys } from "@/lib/db/schema";
import { v1Error } from "@/lib/api-v1";
import type { OnBooked } from "@/lib/api-v1-caller";
import { v1IdempotencyKey } from "@/lib/api-v1-schemas";
import type { ApiContext } from "@/lib/permissions/authorize";

export const API_IDEMPOTENCY_HOURS = 24;
/** A claim without a reservation that is older belongs to a request that died. */
const STALE_CLAIM_MS = 60_000;

const unused = (id: string) => and(eq(apiIdempotencyKeys.id, id), isNull(apiIdempotencyKeys.reservationId));

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const callerOf = (ctx: ApiContext) =>
  ctx.actor.apiKeyId ? `key:${ctx.actor.apiKeyId}` : `oauth:${ctx.actor.userId}:${ctx.actor.clientId}`.slice(0, 80);

/** The value of the header, null without one, or the refusal. */
export function idempotencyKeyOf(request: Request): string | null | Response {
  const key = request.headers.get("idempotency-key");
  if (key === null) return null;
  const parsed = v1IdempotencyKey.safeParse(key);
  if (parsed.success) return parsed.data;
  return v1Error(400, "INVALID_PARAMETER", parsed.error.issues[0].message, { parameter: "Idempotency-Key" });
}

export type Claim =
  /** Go on: `note` belongs into the transaction of the booking, `release` gives an unused key back. */
  | { state: "claimed"; note: OnBooked; release: () => Promise<void> }
  /** The first request made this reservation. */
  | { state: "repeat"; reservationId: string }
  | { state: "refused"; response: Response };

/** The request took so long that another one with the same key went on in its place. */
export class ClaimLost extends Error {}

export const inProgress = () =>
  v1Error(
    409,
    "IDEMPOTENCY_IN_PROGRESS",
    "Die erste Anfrage mit diesem Idempotency-Key läuft noch. Bitte wiederholen Sie die Anfrage in ein paar Sekunden.",
  );

export async function claimIdempotencyKey(
  ctx: ApiContext,
  key: string,
  body: unknown,
  now: Date = new Date(),
): Promise<Claim> {
  const requestHash = sha256(JSON.stringify(body));
  const values = { restaurantId: ctx.restaurantId, caller: callerOf(ctx), keyHash: sha256(key) };
  const mine = and(
    eq(apiIdempotencyKeys.restaurantId, values.restaurantId),
    eq(apiIdempotencyKeys.caller, values.caller),
    eq(apiIdempotencyKeys.keyHash, values.keyHash),
  );

  const claim = () =>
    db
      .insert(apiIdempotencyKeys)
      .values({ ...values, requestHash, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: apiIdempotencyKeys.id });
  let [row] = await claim();
  if (!row) {
    const [known] = await db.select().from(apiIdempotencyKeys).where(mine).limit(1);
    if (known) {
      if (known.requestHash !== requestHash) {
        return {
          state: "refused",
          response: v1Error(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "Dieser Idempotency-Key gehört schon zu einer Anfrage mit anderem Inhalt. Bitte verwenden Sie für jede neue Reservierung einen neuen.",
          ),
        };
      }
      if (known.reservationId) return { state: "repeat", reservationId: known.reservationId };
      if (now.getTime() - known.createdAt.getTime() < STALE_CLAIM_MS) {
        return { state: "refused", response: inProgress() };
      }
      // It died before it booked. One that is only slow and books in this
      // moment holds the row: the delete waits for it and finds the id.
      await db.delete(apiIdempotencyKeys).where(unused(known.id));
    }
    [row] = await claim();
    if (!row) return claimIdempotencyKey(ctx, key, body, now);
  }

  const { id } = row;
  return {
    state: "claimed",
    note: async (tx, reservationId) => {
      const noted = await tx
        .update(apiIdempotencyKeys)
        .set({ reservationId })
        .where(eq(apiIdempotencyKeys.id, id))
        .returning({ id: apiIdempotencyKeys.id });
      if (noted.length === 0) throw new ClaimLost();
    },
    release: async () => {
      await db.delete(apiIdempotencyKeys).where(unused(id));
    },
  };
}

/** Deletes keys older than a day. Called by the nightly cron. */
export async function pruneApiIdempotencyKeys(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - API_IDEMPOTENCY_HOURS * 3_600_000);
  const gone = await db
    .delete(apiIdempotencyKeys)
    .where(lt(apiIdempotencyKeys.createdAt, before))
    .returning({ id: apiIdempotencyKeys.id });
  return gone.length;
}
