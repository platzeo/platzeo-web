import { db } from "@/lib/db";
import {
  loyaltyAppleDeviceRegistrations,
  loyaltyCards,
} from "@/lib/db/schema";
import { and, eq, gt, sql } from "drizzle-orm";
import { isOurPassType } from "@/lib/loyalty/apple-webservice-auth";
import { passesToEmptyOn } from "@/lib/loyalty/wallet-retire";

/**
 * Apple PassKit Web Service - list passes updated for a device.
 *
 * GET /v1/devices/{deviceLibraryIdentifier}/registrations/{passTypeIdentifier}
 *   ?passesUpdatedSince={tag}
 *
 * Apple Wallet calls this after being pinged by APNs. We return the serial
 * numbers of all passes registered on this device that have changed since the
 * tag (we use updatedAt.getTime() as the tag). Tag in the response is the
 * most recent updatedAt we saw, so Apple will send it back next time.
 *
 * 200 with body when there are updates, 204 when nothing changed.
 */
export async function GET(
  req: Request,
  {
    params,
  }: {
    params: Promise<{
      deviceLibraryIdentifier: string;
      passTypeIdentifier: string;
    }>;
  },
) {
  const { deviceLibraryIdentifier, passTypeIdentifier } = await params;
  // Apple defines no authentication for this call. A pass type that is not
  // ours has no passes here: answer like "nothing changed" without a query.
  if (!isOurPassType(passTypeIdentifier) || deviceLibraryIdentifier.length > 128) {
    return new Response(null, { status: 204 });
  }
  const url = new URL(req.url);
  const tag = url.searchParams.get("passesUpdatedSince");
  // The tag is whatever we returned as `lastUpdated` last time: epoch ms.
  if (tag !== null && !/^\d{1,16}$/.test(tag)) {
    return new Response("Bad Request", { status: 400 });
  }
  const since = tag === null ? null : Number(tag);

  // Compare on ms-truncated updated_at: Postgres stores microseconds while
  // the tag only carries milliseconds, so `updated_at > to_timestamp(tag)`
  // would keep returning the same pass forever. Truncating both sides lets
  // the list settle to 204 once the device has the latest tag.
  const updatedMs = sql`floor(extract(epoch from ${loyaltyCards.updatedAt}) * 1000)`;

  const rows = await db
    .select({
      serialNumber: loyaltyCards.appleSerialNumber,
      cardId: loyaltyCards.id,
      updatedAt: loyaltyCards.updatedAt,
    })
    .from(loyaltyAppleDeviceRegistrations)
    .innerJoin(
      loyaltyCards,
      eq(loyaltyAppleDeviceRegistrations.cardId, loyaltyCards.id),
    )
    .where(
      and(
        eq(
          loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier,
          deviceLibraryIdentifier,
        ),
        eq(
          loyaltyAppleDeviceRegistrations.passTypeIdentifier,
          passTypeIdentifier,
        ),
        since !== null ? gt(updatedMs, since) : undefined,
      ),
    );

  // Passes of deleted cards, whatever the tag: they are named until the phone
  // has fetched the empty one.
  const deleted = await passesToEmptyOn(deviceLibraryIdentifier);

  if (rows.length === 0 && deleted.length === 0) {
    return new Response(null, { status: 204 });
  }

  let lastUpdated = since ?? 0;
  const serialNumbers: string[] = [];
  for (const r of rows) {
    const ts = new Date(r.updatedAt).getTime();
    if (ts > lastUpdated) lastUpdated = ts;
    serialNumbers.push(r.serialNumber ?? r.cardId);
  }

  for (const { serial, since: at } of deleted) {
    lastUpdated = Math.max(lastUpdated, at.getTime());
    serialNumbers.push(serial);
  }

  return Response.json({
    lastUpdated: String(lastUpdated),
    serialNumbers,
  });
}
