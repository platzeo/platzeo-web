/**
 * Our Telegram bot. It writes to a chat somebody of the restaurant connected
 * and reads nothing but the /start that connects it.
 *
 * Connecting: the settings page makes a channel without a chat and shows a
 * link with a signed code (`telegramLink`). Telegram asks which group the
 * bot shall join and sends `/start <code>` to our webhook
 * (app/api/integrations/telegram), which fills in the chat.
 *
 * Without the three variables below Telegram is not offered:
 *   TELEGRAM_BOT_TOKEN       from @BotFather
 *   TELEGRAM_BOT_USERNAME    without the @
 *   TELEGRAM_WEBHOOK_SECRET  sent back by Telegram with every update
 */
import { createHmac, timingSafeEqual } from "crypto";
import { safeRequest } from "@/lib/webhooks";

export type TelegramBot = { token: string; username: string; secret: string };

export function telegramBot(env: Record<string, string | undefined> = process.env): TelegramBot | null {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_BOT_USERNAME: username, TELEGRAM_WEBHOOK_SECRET: secret } = env;
  return token && username && secret ? { token, username: username.replace(/^@/, ""), secret } : null;
}

// ── The code in the link: 16 bytes channel, 4 bytes expiry, 12 bytes MAC ──

const CODE_MINUTES = 60;

function mac(data: Buffer): Buffer | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const key = createHmac("sha256", secret).update("platzeo:telegram-connect:v1").digest();
  return createHmac("sha256", key).update(data).digest().subarray(0, 12);
}

export function telegramCode(channelId: string, now: Date = new Date()): string | null {
  const data = Buffer.alloc(20);
  Buffer.from(channelId.replace(/-/g, ""), "hex").copy(data);
  data.writeUInt32BE(Math.floor(now.getTime() / 60_000) + CODE_MINUTES, 16);
  const sum = mac(data);
  return sum && Buffer.concat([data, sum]).toString("base64url");
}

/** The channel a code belongs to, or null when it is wrong or too old. */
export function channelOfTelegramCode(code: string, now: Date = new Date()): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) return null;
  const raw = Buffer.from(code, "base64url");
  const data = raw.subarray(0, 20);
  const sum = mac(data);
  if (raw.length !== 32 || !sum || !timingSafeEqual(sum, raw.subarray(20))) return null;
  if (data.readUInt32BE(16) < now.getTime() / 60_000) return null;
  return data.toString("hex", 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** Opens Telegram and asks for the group; `start` instead of `startgroup` is the private chat. */
export function telegramLink(channelId: string, chat: "group" | "private"): string | null {
  const bot = telegramBot();
  const code = telegramCode(channelId);
  return bot && code && `https://t.me/${bot.username}?${chat === "group" ? "startgroup" : "start"}=${code}`;
}

export const telegramSendUrl = (bot: TelegramBot) => `https://api.telegram.org/bot${bot.token}/sendMessage`;

/** An answer of the bot in a chat. A failure is only logged, without the address, which holds the token. */
export async function telegramReply(chatId: string, text: string): Promise<void> {
  const bot = telegramBot();
  if (!bot) return;
  try {
    const res = await safeRequest(telegramSendUrl(bot), {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      timeoutMs: 5000,
    });
    if (res.status !== 200) console.error(`[telegram] reply refused with ${res.status}`);
  } catch {
    console.error("[telegram] reply could not be sent");
  }
}
