/**
 * Apple PassKit Web Service — list passes updated for a device.
 *
 * GET /v1/devices/{deviceLibraryIdentifier}/registrations/{passTypeIdentifier}
 *   ?passesUpdatedSince={tag}
 *
 * Phase-1 stub: we don't yet persist device registrations or push pass
 * updates, so we always respond 204 No Content (= nothing updated since last
 * check). Apple treats this as a valid no-op and won't mark the pass broken.
 */
export async function GET() {
  return new Response(null, { status: 204 });
}
