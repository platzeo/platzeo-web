import { db } from "@/lib/db";
import { loyaltyAppleDeviceRegistrations } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
  authCardBySerial,
  isOurPassType,
  isUuidSerial,
  parseApplePassAuth,
} from "@/lib/loyalty/apple-webservice-auth";
import { passWasRemoved } from "@/lib/loyalty/wallet-retire";

/**
 * Apple PassKit Web Service - register/unregister a device for a pass.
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
 * serial or the card id) and compare it to the header in constant time.
 * Wrong pass type, malformed serial, unknown serial and bad token all yield
 * 401 so nothing can be enumerated.
 */
type Params = Promise<{
  deviceLibraryIdentifier: string;
  passTypeIdentifier: string;
  serialNumber: string;
}>;

async function authenticate(req: Request, params: Params) {
  const { deviceLibraryIdentifier, passTypeIdentifier, serialNumber } = await params;
  if (!isOurPassType(passTypeIdentifier) || !isUuidSerial(serialNumber)) return null;
  const token = parseApplePassAuth(req);
  if (!token) return null;
  const card = await authCardBySerial(serialNumber, token);
  if (!card) return null;
  return { deviceLibraryIdentifier, passTypeIdentifier, cardId: card.id };
}

export async function POST(req: Request, { params }: { params: Params }) {
  const auth = await authenticate(req, params);
  if (!auth) return new Response("Unauthorized", { status: 401 });

  const body = (await req.json().catch(() => null)) as { pushToken?: unknown } | null;
  const pushToken = typeof body?.pushToken === "string" ? body.pushToken.trim() : "";
  if (!pushToken || pushToken.length > 200) {
    return new Response("Bad Request", { status: 400 });
  }

  // Upsert on apple_device_reg_unique_idx; `xmax = 0` is true only for a
  // freshly inserted row, so we can answer 201 vs 200 without a pre-select.
  const [row] = await db
    .insert(loyaltyAppleDeviceRegistrations)
    .values({
      cardId: auth.cardId,
      deviceLibraryIdentifier: auth.deviceLibraryIdentifier,
      passTypeIdentifier: auth.passTypeIdentifier,
      pushToken,
    })
    .onConflictDoUpdate({
      target: [
        loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier,
        loyaltyAppleDeviceRegistrations.passTypeIdentifier,
        loyaltyAppleDeviceRegistrations.cardId,
      ],
      set: { pushToken, updatedAt: new Date() },
    })
    .returning({ inserted: sql<boolean>`(xmax = 0)` });

  return new Response(null, { status: row?.inserted ? 201 : 200 });
}

export async function DELETE(req: Request, { params }: { params: Params }) {
  const auth = await authenticate(req, params);
  if (!auth) {
    const { deviceLibraryIdentifier, passTypeIdentifier, serialNumber } = await params;
    const token = parseApplePassAuth(req);
    const known =
      token !== null &&
      isOurPassType(passTypeIdentifier) &&
      isUuidSerial(serialNumber) &&
      // The card is deleted, and the guest takes its pass off the phone.
      (await passWasRemoved(serialNumber, token, deviceLibraryIdentifier));
    return known ? new Response(null, { status: 200 }) : new Response("Unauthorized", { status: 401 });
  }

  await db
    .delete(loyaltyAppleDeviceRegistrations)
    .where(
      and(
        eq(loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier, auth.deviceLibraryIdentifier),
        eq(loyaltyAppleDeviceRegistrations.passTypeIdentifier, auth.passTypeIdentifier),
        eq(loyaltyAppleDeviceRegistrations.cardId, auth.cardId),
      ),
    );
  return new Response(null, { status: 200 });
}
