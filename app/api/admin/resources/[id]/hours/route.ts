import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { resources, resourceOpeningHours } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { recordEvent } from "@/lib/events";
import { hoursChanges } from "@/lib/events/hours";
import {
  resourceOpeningHoursUpdateSchema,
  zodFieldErrors,
} from "@/lib/validations";

async function ensureOwned(id: string, restaurantId: string) {
  const [row] = await db
    .select({ id: resources.id, name: resources.name })
    .from(resources)
    .where(and(eq(resources.id, id), eq(resources.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const owned = await ensureOwned(id, ctx.restaurantId);
  if (!owned) return notFound("Not found");

  const rows = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);

  return Response.json(rows);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authorize("resources.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const owned = await ensureOwned(id, ctx.restaurantId);
  if (!owned) return notFound("Not found");

  const body = await request.json();
  const parsed = resourceOpeningHoursUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", errors: zodFieldErrors(parsed.error) },
      { status: 400 },
    );
  }

  // The hours as they were, for the audit entry.
  const before = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id));

  // Replace strategy: delete then insert. Small set, simple.
  await db
    .delete(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id));

  if (parsed.data.hours.length > 0) {
    await db.insert(resourceOpeningHours).values(
      parsed.data.hours.map((h) => ({
        resourceId: id,
        dayOfWeek: h.dayOfWeek,
        startTime: h.startTime,
        endTime: h.endTime,
        isActive: h.isActive ?? true,
      })),
    );
  }

  await recordEvent(ctx, {
    action: "resource.hours.updated",
    entity: { type: "resource", id: owned.id, label: owned.name },
    changes: hoursChanges(before, parsed.data.hours),
  });

  const rows = await db
    .select()
    .from(resourceOpeningHours)
    .where(eq(resourceOpeningHours.resourceId, id))
    .orderBy(resourceOpeningHours.dayOfWeek, resourceOpeningHours.startTime);

  return Response.json(rows);
}
