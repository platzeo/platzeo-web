import nodemailer from "nodemailer";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";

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
  to: string;
  subject: string;
  html: string;
  fromName?: string;
}

export async function sendMail({
  to,
  subject,
  html,
  fromName,
}: SendMailOptions): Promise<boolean> {
  // A guest without an e-mail address is stored with a placeholder
  // (lib/guest-placeholder.ts). Nothing is ever sent there.
  if (isPlaceholderEmail(to)) return false;

  const transporter = createTransporter();
  if (!transporter) {
    console.warn("[email] Skipping email to", to, "- SMTP not configured");
    return false;
  }

  const from = fromName
    ? `"${fromName}" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`
    : process.env.SMTP_FROM || process.env.SMTP_USER;

  try {
    const info = await transporter.sendMail({ from, to, subject, html });
    console.log("[email] Sent to", to, "messageId:", info.messageId);
    return true;
  } catch (error) {
    console.error("[email] Failed to send to", to, ":", error);
    return false;
  }
}
