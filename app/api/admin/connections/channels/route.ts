import { randomUUID } from "crypto";
import { type NextRequest } from "next/server";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { sealAddress } from "@/lib/integrations/channel-address";
import { CHANNEL_LABELS } from "@/lib/integrations/channels";
import { telegramBot, telegramLink } from "@/lib/integrations/telegram";
import { authorize } from "@/lib/permissions/authorize";
import { generateWebhookSecret } from "@/lib/webhooks";
import { MAX_CHANNELS, channelsOf, createChannelSchema, offeredChannels, shownChannel } from "./_lib";

/** GET /api/admin/connections/channels: the team channels, without their addresses. */
export async function GET() {
  const ctx = await authorize("webhooks.read");
  if (ctx instanceof Response) return ctx;
  return Response.json({
    channels: (await channelsOf(ctx.restaurantId)).map(shownChannel),
    offered: offeredChannels(),
  });
}

/**
 * POST { kind, url?, topics, includeNames }. Slack and Teams bring the
 * address the service gave out. Telegram answers with `connect`: links that
 * put our bot into a chat; until then the channel waits.
 */
export async function POST(request: NextRequest) {
  const ctx = await authorize("webhooks.manage");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = createChannelSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  const { kind, url, topics, includeNames } = parsed.data;
  if (kind === "telegram" && !telegramBot()) return apiError("NOT_FOUND", { error: "Telegram ist noch nicht verfügbar." });
  if ((await channelsOf(ctx.restaurantId)).length >= MAX_CHANNELS) return apiError("CHANNEL_LIMIT");

  const id = randomUUID();
  const address = kind === "telegram" ? "telegram:" : sealAddress(url!.trim(), id);
  if (!address) return apiError("NOT_FOUND", { error: "Dieser Kanal ist noch nicht verfügbar." });

  const [row] = await db
    .insert(webhooks)
    .values({
      id,
      restaurantId: ctx.restaurantId,
      kind,
      name: CHANNEL_LABELS[kind],
      url: address,
      active: kind !== "telegram",
      secret: generateWebhookSecret(),
      events: topics,
      includeNames,
    })
    .returning();
  await recordEvent(ctx, { action: "channel.created", entity: { type: "webhook", id: row.id, label: row.name } });
  return Response.json(
    {
      ...shownChannel(row),
      ...(kind === "telegram"
        ? { connect: { group: telegramLink(row.id, "group"), private: telegramLink(row.id, "private") } }
        : {}),
    },
    { status: 201 },
  );
}
