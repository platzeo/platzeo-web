import nodemailer from "nodemailer";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import { htmlToText } from "./text";

function createTransporter() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    console.warn(
      "[email] SMTP not configured - SMTP_HOST:",
      host,
      "SMTP_USER:",
      user,
      "SMTP_PASS:",
      pass ? "SET" : "NOT SET",
    );
    return null;
  }

  return nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user, pass },
    // A mail server that does not answer must not hold a worker for longer
    // than its claim on the outbox row lasts (lib/events/mail): the library
    // would wait ten minutes, and a second worker would send the mail again.
    dnsTimeout: 10_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

export interface MailMessage {
  /** One address, or several that all get the same mail. */
  to: string | readonly string[];
  subject: string;
  html: string;
  fromName?: string;
  /**
   * Where an answer to this mail should go. The sender address is a
   * no-reply mailbox; a guest who answers a confirmation means the
   * restaurant. Ignored when it is not an e-mail address.
   */
  replyTo?: string | null;
  /** The text part. Derived from the HTML when left out. */
  text?: string;
  /**
   * The Message-ID header, `<…@…>`. The outbox gives every mail its own fixed
   * one: when a process dies between the mail server's answer and the note
   * that the mail is sent, it goes out again with the same id, and the
   * receiving side recognises the copy.
   */
  messageId?: string;
  /** Ends mails of this kind by a POST, so a mail program can offer it itself (RFC 8058). */
  unsubscribeUrl?: string;
  /** A calendar entry (lib/calendar-file), read by the mail program and attached as a file. */
  calendar?: { method: "REQUEST" | "CANCEL"; content: string };
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/** How handing one mail to the mail server went. */
export type Delivery =
  | { ok: true }
  | {
      ok: false;
      /** The server refused the recipient for good (5xx): trying again is no use. */
      permanent: boolean;
      /** No mail server to talk to: the next mail would fail the same way. */
      unreachable: boolean;
      /** For the outbox row and the log, without any address in it. */
      error: string;
    };

/** Loose on purpose: this only keeps junk out of a header. */
function isAddress(value: string | null | undefined): value is string {
  return !!value && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value.trim());
}

/**
 * For the server log: how many recipients, never who. The log is read by
 * people who have no business with a guest's address, and it is kept longer
 * than the guest's data may be (finding MA-23). The message id is what the
 * mail server's own log is searched with.
 */
function recipientCount(list: readonly string[]): string {
  return list.length === 1 ? "1 recipient" : `${list.length} recipients`;
}

/** An error text without the addresses a mail server likes to repeat in it. */
function withoutAddresses(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "<address>");
}

/** Errors of the connection or the login, not of this one mail. */
const UNREACHABLE = new Set(["ECONNECTION", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "EAUTH", "ENOAUTH"]);

function failure(error: unknown): Exclude<Delivery, { ok: true }> {
  const e = (error ?? {}) as { code?: unknown; responseCode?: unknown; command?: unknown };
  const code = typeof e.responseCode === "number" ? e.responseCode : 0;
  const recipientRefused =
    e.code === "EENVELOPE" &&
    ((e.command === "RCPT TO" && code >= 500 && code < 600) ||
      // The library itself refuses an address no server would take.
      (e.command === "API" && error instanceof Error && error.message.startsWith("Invalid recipient")));
  return {
    ok: false,
    permanent: recipientRefused,
    unreachable: typeof e.code === "string" && UNREACHABLE.has(e.code),
    error: withoutAddresses(error).slice(0, 500),
  };
}

/** Hands one mail to the mail server and says how it went. Never throws. */
export async function deliverMail({
  to: recipients,
  subject,
  html,
  fromName,
  replyTo,
  text,
  messageId,
  calendar,
  unsubscribeUrl,
  attachments,
}: MailMessage): Promise<Delivery> {
  // A guest without an e-mail address is stored with a placeholder
  // (lib/guest-placeholder.ts). Nothing is ever sent there.
  const list = (typeof recipients === "string" ? [recipients] : [...recipients]).filter(
    (address) => !!address && !isPlaceholderEmail(address),
  );
  if (list.length === 0) return { ok: false, permanent: true, unreachable: false, error: "no recipient" };

  const transporter = createTransporter();
  if (!transporter) {
    console.warn(`[email] Skipping a mail (${recipientCount(list)}) - SMTP not configured`);
    return { ok: false, permanent: false, unreachable: true, error: "SMTP not configured" };
  }

  // As an object, so the mail library quotes the name: a restaurant called
  // `Zum "Löwen"` or `Müller, Schmidt & Co.` used to break the header.
  const address = process.env.SMTP_FROM || process.env.SMTP_USER || "";
  const from = fromName ? { name: fromName, address } : address;

  try {
    const info = await transporter.sendMail({
      from,
      to: list,
      subject,
      html,
      // Every mail goes out as text and HTML (multipart/alternative).
      text: text ?? htmlToText(html),
      ...(isAddress(replyTo) ? { replyTo: replyTo.trim() } : {}),
      ...(messageId ? { messageId } : {}),
      ...(unsubscribeUrl
        ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
        : {}),
      ...(calendar ? { icalEvent: { ...calendar, filename: "reservierung.ics" } } : {}),
      ...(attachments ? { attachments } : {}),
    });
    console.log(`[email] Sent (${recipientCount(list)}) messageId:`, info.messageId);
    return { ok: true };
  } catch (error) {
    const result = failure(error);
    console.error(`[email] Failed to send (${recipientCount(list)}):`, result.error);
    return result;
  }
}

/** The same for a caller that only wants to know whether the server took it. */
export async function sendMail(message: MailMessage): Promise<boolean> {
  return (await deliverMail(message)).ok;
}
