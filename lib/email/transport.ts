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
  });
}

interface SendMailOptions {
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
}

/** Loose on purpose: this only keeps junk out of a header. */
function isAddress(value: string | null | undefined): value is string {
  return !!value && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value.trim());
}

export async function sendMail({
  to: recipients,
  subject,
  html,
  fromName,
  replyTo,
  text,
}: SendMailOptions): Promise<boolean> {
  // A guest without an e-mail address is stored with a placeholder
  // (lib/guest-placeholder.ts). Nothing is ever sent there.
  const list = (typeof recipients === "string" ? [recipients] : [...recipients]).filter(
    (address) => !!address && !isPlaceholderEmail(address),
  );
  if (list.length === 0) return false;
  const to = list.join(", ");

  const transporter = createTransporter();
  if (!transporter) {
    console.warn("[email] Skipping email to", to, "- SMTP not configured");
    return false;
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
    });
    console.log("[email] Sent to", to, "messageId:", info.messageId);
    return true;
  } catch (error) {
    console.error("[email] Failed to send to", to, ":", error);
    return false;
  }
}
