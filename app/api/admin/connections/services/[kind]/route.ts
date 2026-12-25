import { and, eq } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { connections, restaurants } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { canStoreSecrets, connectionOf, credentialsOf, saveConnection } from "@/lib/integrations/connections";
import { matomoProblem } from "@/lib/integrations/matomo-check";
import { NEWSLETTER_SERVICES, type Choices, type Credentials } from "@/lib/integrations/newsletter-service";
import { ServiceError } from "@/lib/integrations/service-request";
import {
  SERVICE_LABELS,
  isNewsletterKind,
  isServiceKind,
  trackingSettings,
  type NewsletterKind,
  type ServiceKind,
} from "@/lib/integrations/services";
import { authorize, type RestaurantContext } from "@/lib/permissions/authorize";

type Params = { params: Promise<{ kind: string }> };

const entries = z.record(z.string().max(40), z.string().max(500));
const bodySchema = z.object({ credentials: entries.optional(), settings: entries.optional() });

const gone = () => apiError("NOT_FOUND", { error: "Diesen Dienst gibt es hier nicht." });

async function open(params: Params["params"]): Promise<Response | { ctx: RestaurantContext; kind: ServiceKind }> {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const { kind } = await params;
  if (!isServiceKind(kind) || (isNewsletterKind(kind) && !canStoreSecrets())) return gone();
  return { ctx, kind };
}

/** The key that was entered now, else the stored one. */
async function keyFor(restaurantId: string, kind: NewsletterKind, entered: Credentials | undefined): Promise<Credentials | Response> {
  const { fields } = NEWSLETTER_SERVICES[kind];
  if (entered) {
    const errors: Record<string, string> = {};
    for (const f of fields) {
      if (!entered[f]?.trim()) errors[f] = "Bitte füllen Sie dieses Feld aus.";
      // Copied from a shortened display, for example with "…" in the middle.
      else if (!/^[\x21-\x7e]+$/.test(entered[f].trim())) errors[f] = "Das ist kein vollständiger Schlüssel. Bitte kopieren Sie ihn noch einmal.";
    }
    if (Object.keys(errors).length > 0) return validationError(errors);
    return Object.fromEntries(fields.map((f) => [f, entered[f].trim()]));
  }
  const row = await connectionOf(restaurantId, kind);
  return (row && credentialsOf(row)) ?? validationError({ [fields[0]]: "Bitte geben Sie den Schlüssel neu ein." });
}

const refused = (kind: NewsletterKind, err: unknown): Response => {
  if (!(err instanceof ServiceError)) throw err;
  return err.kind === "connection"
    ? validationError({ [NEWSLETTER_SERVICES[kind].fields[0]]: err.message })
    : apiError("SERVICE_UNAVAILABLE", { error: `${err.message} Bitte versuchen Sie es in ein paar Minuten erneut.` });
};

/**
 * POST { credentials? }: checks the key of a newsletter service and answers
 * with what can be chosen there. Nothing is stored.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const opened = await open(params);
  if (opened instanceof Response) return opened;
  const { ctx, kind } = opened;
  if (!isNewsletterKind(kind)) return gone();
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const credentials = await keyFor(ctx.restaurantId, kind, parsed.data.credentials);
  if (credentials instanceof Response) return credentials;
  try {
    await NEWSLETTER_SERVICES[kind].check(credentials);
    return Response.json(await NEWSLETTER_SERVICES[kind].choices(credentials));
  } catch (err) {
    return refused(kind, err);
  }
}

/** PUT { credentials?, settings }: connects the service, or changes what was chosen. */
export async function PUT(request: NextRequest, { params }: Params) {
  const opened = await open(params);
  if (opened instanceof Response) return opened;
  const { ctx, kind } = opened;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const input = parsed.data.settings ?? {};

  let credentials: Credentials | undefined;
  let settings: Record<string, string>;
  if (isNewsletterKind(kind)) {
    const other = await db
      .select({ kind: connections.kind })
      .from(connections)
      .where(eq(connections.restaurantId, ctx.restaurantId))
      .then((rows) => rows.find((r) => isNewsletterKind(r.kind) && r.kind !== kind));
    if (other) {
      return apiError("NEWSLETTER_CONNECTED", {
        error: `${SERVICE_LABELS[other.kind as NewsletterKind]} ist schon verbunden. Bitte trennen Sie die Verbindung zuerst.`,
      });
    }
    const key = await keyFor(ctx.restaurantId, kind, parsed.data.credentials);
    if (key instanceof Response) return key;
    let choices: Choices;
    try {
      await NEWSLETTER_SERVICES[kind].check(key);
      choices = await NEWSLETTER_SERVICES[kind].choices(key);
    } catch (err) {
      return refused(kind, err);
    }
    if (choices.problem) return validationError({ list: choices.problem });
    const list = choices.lists.find((l) => l.id === input.list);
    if (!list) return validationError({ list: "Bitte wählen Sie eine Liste." });
    const template = choices.templates?.find((t) => t.id === input.template);
    if (choices.templates && !template) return validationError({ template: "Bitte wählen Sie eine Vorlage." });
    settings = { list: list.id, listName: list.name, ...(template ? { template: template.id } : {}) };
    credentials = parsed.data.credentials ? key : undefined;
  } else {
    const checked = trackingSettings(kind, input);
    if (!checked.ok) return validationError({ [checked.field]: checked.message });
    settings = checked.settings;
    const problem = kind === "matomo" ? await matomoProblem(settings.url) : null;
    if (problem) return validationError({ url: problem });
  }

  const before = await connectionOf(ctx.restaurantId, kind);
  const row = await saveConnection(ctx.restaurantId, kind, { credentials, settings });
  if (!row) return gone();
  // Connected to be used: the box is on the form from now on.
  if (!before && isNewsletterKind(kind)) {
    await db.update(restaurants).set({ newsletterEnabled: true, updatedAt: new Date() }).where(eq(restaurants.id, ctx.restaurantId));
  }
  await recordEvent(ctx, {
    action: before ? "connection.updated" : "connection.created",
    entity: { type: "connection", id: row.id, label: SERVICE_LABELS[kind] },
  });
  return Response.json({ kind, settings }, { status: before ? 200 : 201 });
}

/** DELETE: nothing more is sent or measured. What the service has stays there. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const opened = await open(params);
  if (opened instanceof Response) return opened;
  const { ctx, kind } = opened;
  const [row] = await db
    .delete(connections)
    .where(and(eq(connections.restaurantId, ctx.restaurantId), eq(connections.kind, kind)))
    .returning({ id: connections.id });
  if (!row) return gone();
  await recordEvent(ctx, { action: "connection.deleted", entity: { type: "connection", id: row.id, label: SERVICE_LABELS[kind] } });
  return Response.json({ success: true });
}
