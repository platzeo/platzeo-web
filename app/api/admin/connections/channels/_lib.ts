import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { webhooks } from "@/lib/db/schema";
import { canStoreAddresses } from "@/lib/integrations/channel-address";
import { CHANNEL_KINDS, TEAM_TOPICS, channelUrlProblem, type ChannelKind } from "@/lib/integrations/channels";
import { telegramBot } from "@/lib/integrations/telegram";

export const MAX_CHANNELS = 20;

type Row = typeof webhooks.$inferSelect;

export const channelsOf = (restaurantId: string): Promise<Row[]> =>
  db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.restaurantId, restaurantId), ne(webhooks.kind, "webhook")))
    .orderBy(asc(webhooks.createdAt));

/** The kinds this server can connect: Slack and Teams with a key for their addresses, Telegram with a bot. */
export const offeredChannels = (): ChannelKind[] =>
  CHANNEL_KINDS.filter((kind) => (kind === "telegram" ? telegramBot() !== null : canStoreAddresses()));

/** What the page sees. The address opens the channel for whoever has it and stays here. */
export function shownChannel(row: Row) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    topics: row.events,
    includeNames: row.includeNames,
    /** Telegram: nobody has put the bot into a chat yet. */
    waiting: row.kind === "telegram" && row.url === "telegram:",
    lastTriggeredAt: row.lastTriggeredAt,
    lastError: row.lastError,
    lastStatusCode: row.lastStatusCode,
    createdAt: row.createdAt,
  };
}

const CHOOSE = "Bitte wählen Sie mindestens eine Nachricht.";
const name = z.string().trim().min(1, "Bitte geben Sie einen Namen ein.").max(100);
const topics = z.array(z.enum(TEAM_TOPICS), CHOOSE).min(1, CHOOSE).transform((list) => TEAM_TOPICS.filter((t) => list.includes(t)));

export const createChannelSchema = z
  .object({ kind: z.enum(CHANNEL_KINDS), url: z.string().max(2000).optional(), topics, includeNames: z.boolean() })
  .superRefine((value, ctx) => {
    if (value.kind === "telegram") return;
    const problem = channelUrlProblem(value.kind, value.url ?? "");
    if (problem) ctx.addIssue({ code: "custom", path: ["url"], message: problem });
  });

export const updateChannelSchema = z.object({
  name: name.optional(),
  topics: topics.optional(),
  includeNames: z.boolean().optional(),
});
