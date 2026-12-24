/**
 * Team messages: what can be told, and to which kind of channel. No imports
 * that need the server, the settings page uses this file.
 *
 * A channel is a row of `webhooks` with a `kind` of its own
 * (lib/integrations/team-messages.ts): its messages go through the same
 * queue, retries and delivery log as a webhook.
 */
export const CHANNEL_KINDS = ["slack", "teams", "telegram"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const isChannelKind = (value: unknown): value is ChannelKind =>
  typeof value === "string" && (CHANNEL_KINDS as readonly string[]).includes(value);

export const CHANNEL_LABELS: Record<ChannelKind, string> = {
  slack: "Slack",
  teams: "Microsoft Teams",
  telegram: "Telegram",
};

/** What a message can be about, chosen per channel. Stored in `webhooks.events`. */
export const TEAM_TOPICS = ["new", "request", "cancelled"] as const;
export type TeamTopic = (typeof TEAM_TOPICS)[number];

export const TEAM_TOPIC_LABELS: Record<TeamTopic, string> = {
  new: "Neue Reservierung",
  request: "Neue Anfrage",
  cancelled: "Stornierung",
};

/** Hosts an address of the channel can have. The end of a name matches with its dot. */
const HOSTS: Record<Exclude<ChannelKind, "telegram">, string[]> = {
  slack: ["hooks.slack.com"],
  // Addresses the Workflows app of Teams hands out.
  teams: [".logic.azure.com", ".api.powerplatform.com", ".api.powerautomate.com", ".flow.microsoft.com"],
};

/** Why `raw` cannot be the address of this channel, or null. */
export function channelUrlProblem(kind: Exclude<ChannelKind, "telegram">, raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "Bitte fügen Sie die ganze Adresse ein. Sie beginnt mit https://.";
  }
  const host = url.hostname.toLowerCase();
  if (kind === "teams" && host.endsWith("webhook.office.com")) {
    return "Diese Adresse gehört zu den alten Connectors, die Microsoft abgeschaltet hat. Bitte legen Sie in Teams einen Workflow an.";
  }
  const known = HOSTS[kind].some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
  if (url.protocol !== "https:" || url.username || url.password || !known) {
    return kind === "slack"
      ? "Das ist keine Webhook-Adresse von Slack. Sie beginnt mit https://hooks.slack.com/."
      : "Das ist keine Workflow-Adresse von Microsoft Teams.";
  }
  return null;
}
