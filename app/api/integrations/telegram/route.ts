import { timingSafeEqual } from "crypto";
import { and, eq } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { restaurants, webhooks } from "@/lib/db/schema";
import { recordEvent } from "@/lib/events";
import { channelOfTelegramCode, telegramBot, telegramReply } from "@/lib/integrations/telegram";

type Update = {
  message?: { text?: string; migrate_to_chat_id?: number; chat?: { id?: number; title?: string; type?: string } };
};

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * POST /api/integrations/telegram: what happens in the chats of our bot.
 * Only two things matter: `/start <code>` connects the chat with the channel
 * of the code, and a group that became a supergroup has a new id. Everything
 * else is answered with 200 and forgotten, or Telegram would send it again.
 */
export async function POST(request: NextRequest) {
  const bot = telegramBot();
  if (!bot || !same(request.headers.get("x-telegram-bot-api-secret-token") ?? "", bot.secret)) {
    return Response.json({ error: "Nicht gefunden", code: "NOT_FOUND" }, { status: 404 });
  }
  const { message } = ((await request.json().catch(() => null)) ?? {}) as Update;
  const chat = message?.chat;
  const ok = Response.json({ ok: true });
  if (!chat || !Number.isSafeInteger(chat.id)) return ok;
  const chatId = String(chat.id);

  if (Number.isSafeInteger(message.migrate_to_chat_id)) {
    await db
      .update(webhooks)
      .set({ url: `telegram:${message.migrate_to_chat_id}` })
      .where(and(eq(webhooks.kind, "telegram"), eq(webhooks.url, `telegram:${chatId}`)));
    return ok;
  }

  const code = /^\/start(?:@\w+)? (\S+)$/.exec(message.text?.trim() ?? "")?.[1];
  if (!code) return ok;
  const channelId = channelOfTelegramCode(code);
  // A code connects once: the channel must still be without a chat.
  const [row] = channelId
    ? await db
        .update(webhooks)
        .set({
          url: `telegram:${chatId}`,
          active: true,
          name: `Telegram: ${(chat.title ?? "privater Chat").slice(0, 80)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(webhooks.id, channelId), eq(webhooks.kind, "telegram"), eq(webhooks.url, "telegram:")))
        .returning({ id: webhooks.id, name: webhooks.name, restaurantId: webhooks.restaurantId })
    : [];
  if (!row) {
    await telegramReply(chatId, "Dieser Link gilt nicht mehr. Bitte erstellen Sie in platzeo unter Einstellungen, Verbindungen einen neuen.");
    return ok;
  }
  // Telegram says which chat, not which of our people.
  await recordEvent(
    { unknown: true },
    { action: "channel.connected", restaurantId: row.restaurantId, entity: { type: "webhook", id: row.id, label: row.name } },
  );
  const [restaurant] = await db.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, row.restaurantId)).limit(1);
  await telegramReply(chatId, `Verbunden. Hier kommen ab jetzt die Nachrichten von ${restaurant.name}.`);
  return ok;
}
