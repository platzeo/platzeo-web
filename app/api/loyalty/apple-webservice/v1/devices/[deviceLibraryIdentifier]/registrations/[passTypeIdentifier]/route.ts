import { db } from "@/lib/db";
import {
  loyaltyAppleDeviceRegistrations,
  loyaltyCards,
} from "@/lib/db/schema";
import { and, eq, gt } from "drizzle-orm";

/**
 * Apple PassKit Web Service — list passes updated for a device.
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
  const url = new URL(req.url);
  const tag = url.searchParams.get("passesUpdatedSince");
  const since = tag ? new Date(Number(tag)) : null;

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
        since ? gt(loyaltyCards.updatedAt, since) : undefined,
      ),
    );

  if (rows.length === 0) {
    return new Response(null, { status: 204 });
  }

  let lastUpdated = 0;
  const serialNumbers: string[] = [];
  for (const r of rows) {
    const ts = new Date(r.updatedAt).getTime();
    if (ts > lastUpdated) lastUpdated = ts;
    serialNumbers.push(r.serialNumber ?? r.cardId);
  }

  return Response.json({
    lastUpdated: String(lastUpdated),
    serialNumbers,
  });
}
