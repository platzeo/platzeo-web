/**
 * Apple PassKit Web Service — register/unregister a device for a pass.
 *
 * POST   /v1/devices/{device}/registrations/{passType}/{serial}
 *   Body: { pushToken: "..." }
 *   201 on new registration, 200 if already registered.
 *
 * DELETE /v1/devices/{device}/registrations/{passType}/{serial}
 *   200 on success.
 *
 * Phase-1 stub: we accept and log, but don't yet persist device tokens (no
 * push updates implemented). Logging is enough to validate the plumbing.
 */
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
  const body = (await req.json().catch(() => null)) as { pushToken?: string } | null;
  console.info("[apple-webservice] register:", {
    deviceLibraryIdentifier,
    passTypeIdentifier,
    serialNumber,
    pushToken: body?.pushToken ? "set" : "missing",
  });
  return new Response(null, { status: 201 });
}

export async function DELETE(
  _req: Request,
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
  console.info("[apple-webservice] unregister:", {
    deviceLibraryIdentifier,
    passTypeIdentifier,
    serialNumber,
  });
  return new Response(null, { status: 200 });
}
