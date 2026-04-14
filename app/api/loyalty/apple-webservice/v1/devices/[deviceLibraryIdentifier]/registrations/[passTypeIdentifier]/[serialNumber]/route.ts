import { db } from "@/lib/db";
import {
  loyaltyAppleDeviceRegistrations,
  loyaltyCards,
} from "@/lib/db/schema";
import { and, eq, or } from "drizzle-orm";

/**
 * Apple PassKit Web Service — register/unregister a device for a pass.
 *
 * POST   /v1/devices/{device}/registrations/{passType}/{serial}
 *   Authorization: ApplePass <authenticationToken>
 *   Body: { pushToken: "..." }
 *   201 on new registration, 200 if already registered, 401 if token invalid.
 *
 * DELETE /v1/devices/{device}/registrations/{passType}/{serial}
 *   Authorization: ApplePass <authenticationToken>
 *   200 on success, 401 if token invalid.
 *
 * The authenticationToken we hand out in the .pkpass is the card's qrToken,
 * so we look up the card by serialNumber (which is either the Apple-specific
 * serial or the card id) and compare it to the header.
 */
async function authCardBySerial(serialNumber: string, token: string) {
  const [row] = await db
    .select({
      id: loyaltyCards.id,
      qrToken: loyaltyCards.qrToken,
    })
    .from(loyaltyCards)
    .where(
      or(
        eq(loyaltyCards.appleSerialNumber, serialNumber),
        eq(loyaltyCards.id, serialNumber),
      ),
    )
    .limit(1);
  if (!row) return null;
  if (row.qrToken !== token) return null;
  return row;
}

function parseAuth(req: Request): string | null {
  const authHeader = req.headers.get("authorization") ?? "";
  const match = /^ApplePass\s+(.+)$/i.exec(authHeader);
  return match ? match[1].trim() : null;
}

export async function POST(
  req: Request,
  {
    params,
  }: {
    params: Promise<{
      deviceLibraryIdentifier: string;
      passTypeIdentifier: string;
      serialNumber: string;
    }>;
  },
) {
  const { deviceLibraryIdentifier, passTypeIdentifier, serialNumber } = await params;

  const token = parseAuth(req);
  if (!token) return new Response("Unauthorized", { status: 401 });

  const card = await authCardBySerial(serialNumber, token);
  if (!card) return new Response("Unauthorized", { status: 401 });

  const body = (await req.json().catch(() => null)) as { pushToken?: string } | null;
  if (!body?.pushToken) {
    return new Response("Bad Request", { status: 400 });
  }

  const [existing] = await db
    .select({ id: loyaltyAppleDeviceRegistrations.id })
    .from(loyaltyAppleDeviceRegistrations)
    .where(
      and(
        eq(loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier, deviceLibraryIdentifier),
        eq(loyaltyAppleDeviceRegistrations.passTypeIdentifier, passTypeIdentifier),
        eq(loyaltyAppleDeviceRegistrations.cardId, card.id),
      ),
    )
    .limit(1);

  if (existing) {
    await db
      .update(loyaltyAppleDeviceRegistrations)
      .set({ pushToken: body.pushToken, updatedAt: new Date() })
      .where(eq(loyaltyAppleDeviceRegistrations.id, existing.id));
    return new Response(null, { status: 200 });
  }

  await db.insert(loyaltyAppleDeviceRegistrations).values({
    cardId: card.id,
    deviceLibraryIdentifier,
    passTypeIdentifier,
    pushToken: body.pushToken,
  });
  return new Response(null, { status: 201 });
}

export async function DELETE(
  req: Request,
  {
    params,
  }: {
    params: Promise<{
      deviceLibraryIdentifier: string;
      passTypeIdentifier: string;
      serialNumber: string;
    }>;
  },
) {
  const { deviceLibraryIdentifier, passTypeIdentifier, serialNumber } = await params;

  const token = parseAuth(req);
  if (!token) return new Response("Unauthorized", { status: 401 });

  const card = await authCardBySerial(serialNumber, token);
  if (!card) return new Response("Unauthorized", { status: 401 });

  await db
    .delete(loyaltyAppleDeviceRegistrations)
    .where(
      and(
        eq(loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier, deviceLibraryIdentifier),
        eq(loyaltyAppleDeviceRegistrations.passTypeIdentifier, passTypeIdentifier),
        eq(loyaltyAppleDeviceRegistrations.cardId, card.id),
      ),
    );
  return new Response(null, { status: 200 });
}
