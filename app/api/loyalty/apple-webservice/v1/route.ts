/**
 * Apple PassKit Web Service entry point (phase 1 stub).
 *
 * Apple Wallet doesn't call the bare `/v1` URL directly, but users (and
 * monitoring) hitting the baked-in `webServiceURL` from a pass shouldn't see a
 * 404. This returns a lightweight OK JSON.
 *
 * The sibling route files implement the actual endpoints Apple calls:
 *   POST   /v1/devices/{device}/registrations/{passType}/{serial}
 *   DELETE /v1/devices/{device}/registrations/{passType}/{serial}
 *   GET    /v1/devices/{device}/registrations/{passType}?passesUpdatedSince={tag}
 *   GET    /v1/passes/{passType}/{serial}
 *   POST   /v1/log
 */
export async function GET() {
  return Response.json({
    ok: true,
    service: "platzeo apple-pass-webservice",
    version: "v1",
  });
}
