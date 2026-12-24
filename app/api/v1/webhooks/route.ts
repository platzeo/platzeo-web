import { type NextRequest } from "next/server";
import { webhookHostRefusal, webhookUrlRefusal } from "@/app/api/admin/webhooks/_lib/input";
import { API_ERRORS } from "@/lib/api-errors";
import { v1Body, v1Error, v1Json } from "@/lib/api-v1";
import { MAX_WEBHOOKS_PER_KEY, createV1Webhook, listV1Webhooks } from "@/lib/api-v1-webhooks";
import { v1CreateWebhook } from "@/lib/api-v1-schemas";
import { authorize, forbidden } from "@/lib/permissions/authorize";
import { permissionForEvent } from "@/lib/webhook-payloads";

/** GET /api/v1/webhooks: the webhooks this key has set up. */
export async function GET() {
  const ctx = await authorize("api.webhooks.manage", { api: true });
  if (ctx instanceof Response) return ctx;
  return v1Json({ webhooks: await listV1Webhooks(ctx) });
}

/** POST /api/v1/webhooks: sets one up. The answer is the only one with the secret. */
export async function POST(request: NextRequest) {
  const ctx = await authorize("api.webhooks.manage", { api: true });
  if (ctx instanceof Response) return ctx;
  const input = await v1Body(request, v1CreateWebhook);
  if (input instanceof Response) return input;

  // No detour around the rights of the key. Asked again with every event.
  const missing = input.events.map(permissionForEvent).find((permission) => !ctx.can(permission));
  if (missing) return forbidden(missing);

  // The same guard against addresses inside our own network as in the admin.
  const refusal = webhookUrlRefusal(input.url);
  if (refusal) return v1Error(400, refusal.code, API_ERRORS[refusal.code].error);
  const host = await webhookHostRefusal(input.url);
  if (host.refused) {
    const { error, code } = (await host.refused.json()) as { error: string; code: string };
    return v1Error(400, code, error);
  }

  if ((await listV1Webhooks(ctx)).length >= MAX_WEBHOOKS_PER_KEY) {
    return v1Error(409, "TOO_MANY_WEBHOOKS", `Ein Schlüssel kann höchstens ${MAX_WEBHOOKS_PER_KEY} Webhooks haben.`, {
      max: MAX_WEBHOOKS_PER_KEY,
    });
  }
  return v1Json(await createV1Webhook(ctx, input), { status: 201 });
}
