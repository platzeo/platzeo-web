/**
 * Messages about reservations to Slack, Microsoft Teams and Telegram.
 *
 * recordEvent() (lib/events/record.ts) calls `queueTeamMessages` wherever it
 * queues a push notification, in the same transaction, so a channel hears of
 * exactly what the staff app hears of: not of a booking whose e-mail address
 * is still unconfirmed. Each message is a row of the webhook outbox.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { todayStr } from "@/lib/dates";
import { db } from "@/lib/db";
import { reservations, webhookOutbox, webhooks } from "@/lib/db/schema";
import { appBaseUrl } from "@/lib/security";
import { isChannelKind, TEAM_TOPIC_LABELS, type ChannelKind, type TeamTopic } from "@/lib/integrations/channels";
import { scheduleWebhookDrain } from "@/lib/webhooks";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type TeamMessage = {
  topic: TeamTopic;
  /** Left out when the channel is to see no names. */
  guestName: string | null;
  date: string;
  time: string;
  partySize: number;
  url: string;
  test?: boolean;
};

const DAY = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

export function teamMessageText(m: TeamMessage): string {
  const facts = [
    m.guestName,
    `${m.partySize} ${m.partySize === 1 ? "Person" : "Personen"}`,
    `${DAY.format(new Date(`${m.date}T12:00:00Z`))}, ${m.time.slice(0, 5)} Uhr`,
  ];
  return `${m.test ? "Test: " : ""}${TEAM_TOPIC_LABELS[m.topic]}: ${facts.filter(Boolean).join(", ")}`;
}

/** A name can hold what a channel reads as formatting or as a mention. */
const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cardText = (s: string) => s.replace(/([\\`*_{}[\]()#+!|~<>])/g, "\\$1");

/** The request body for a channel. `chatId` is only for Telegram. */
export function teamMessageBody(kind: ChannelKind, message: TeamMessage, chatId = ""): string {
  const text = teamMessageText(message);
  const open = "Reservierung öffnen";
  if (kind === "slack") return JSON.stringify({ text: `${slackText(text)}\n<${message.url}|${open}>` });
  if (kind === "telegram") {
    return JSON.stringify({ chat_id: chatId, text: `${text}\n${message.url}`, link_preview_options: { is_disabled: true } });
  }
  return JSON.stringify({
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [{ type: "TextBlock", text: cardText(text), wrap: true }],
          actions: [{ type: "Action.OpenUrl", title: open, url: message.url }],
        },
      },
    ],
  });
}

/** `telegram:<chat id>` is how the address of a Telegram channel is stored. */
export const telegramChatOf = (url: string) => (url.startsWith("telegram:") ? url.slice("telegram:".length) : "");

export function sampleTeamMessage(hook: { restaurantId: string; events: string[]; includeNames: boolean }): TeamMessage {
  return {
    topic: (hook.events[0] as TeamTopic) ?? "new",
    guestName: hook.includeNames ? "A. Beispiel" : null,
    date: todayStr(),
    time: "19:30",
    partySize: 4,
    url: `${appBaseUrl()}/admin/open?r=${hook.restaurantId}`,
    test: true,
  };
}

/** Writes one outbox row per channel that wants to know. Never throws. */
export async function queueTeamMessages(
  conn: typeof db | Tx,
  restaurantId: string,
  about: {
    kind: string;
    reservationId: string;
    payload: { guestName: string; date: string; time: string; partySize: number };
  },
): Promise<void> {
  if (about.kind !== "reservation.created" && about.kind !== "reservation.cancelled") return;
  try {
    // A savepoint: what goes wrong here must not undo the change itself.
    await conn.transaction(async (tx) => {
      const channels = await tx
        .select()
        .from(webhooks)
        .where(and(eq(webhooks.restaurantId, restaurantId), eq(webhooks.active, true), ne(webhooks.kind, "webhook")));
      if (channels.length === 0) return;
      let topic: TeamTopic = "cancelled";
      if (about.kind === "reservation.created") {
        const [row] = await tx
          .select({ status: reservations.status })
          .from(reservations)
          .where(eq(reservations.id, about.reservationId))
          .limit(1);
        topic = row?.status === "pending" ? "request" : "new";
      }
      const url = `${appBaseUrl()}/admin/open?r=${restaurantId}&reservation=${about.reservationId}`;
      const { guestName, ...visit } = about.payload;
      const rows = channels.flatMap((hook) =>
        isChannelKind(hook.kind) && hook.events.includes(topic)
          ? [
              {
                webhookId: hook.id,
                event: `team.${topic}`,
                subject: about.reservationId,
                // Not now(), the start of the transaction: the reservation is
                // locked here, so this is the order of its changes.
                createdAt: sql`clock_timestamp()`,
                body: teamMessageBody(
                  hook.kind,
                  { ...visit, topic, url, guestName: hook.includeNames ? guestName : null },
                  telegramChatOf(hook.url),
                ),
              },
            ]
          : [],
      );
      if (rows.length === 0) return;
      await tx.insert(webhookOutbox).values(rows);
      // Runs after the commit; what it misses goes with the cron.
      scheduleWebhookDrain(0);
    });
  } catch (err) {
    console.error("[team messages] could not queue:", err);
  }
}
