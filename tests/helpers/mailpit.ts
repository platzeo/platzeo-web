/**
 * Client for the local Mailpit inbox (http://localhost:8025), where every
 * mail of the test server ends up.
 *
 * The inbox is shared with the dev server and with other people working in
 * the same stack. Tests therefore use addresses in TEST_MAIL_DOMAIN (see
 * `uniqueEmail`) and this client never deletes anything else.
 */
import { MAILPIT_URL, TEST_HOST, TEST_MAIL_DOMAIN, TEST_ORIGIN } from "./env";

export interface Mail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  /** Every href in the HTML body, in document order. */
  links: string[];
  date: Date;
  attachments: { name: string; type: string; size: number }[];
}

interface MailpitSummary {
  ID: string;
  Subject: string;
  Created: string;
  To: { Address: string }[] | null;
}

interface MailpitMessage extends MailpitSummary {
  From: { Address: string } | null;
  HTML: string;
  Text: string;
  Attachments: { FileName: string; ContentType: string; Size: number }[] | null;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${MAILPIT_URL}${path}`, init);
  if (!res.ok) {
    throw new Error(`Mailpit ${init?.method ?? "GET"} ${path} answered ${res.status}. Is the local stack up?`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    // Deletes answer with a plain "ok".
    return null as T;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** Every href of an HTML document. */
export function extractLinks(html: string): string[] {
  const links: string[] = [];
  for (const match of html.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    links.push(decodeEntities(match[1] ?? match[2] ?? ""));
  }
  return links;
}

async function search(query: string): Promise<MailpitSummary[]> {
  const data = await api<{ messages: MailpitSummary[] }>(
    `/api/v1/search?query=${encodeURIComponent(query)}&limit=50`,
  );
  return data.messages ?? [];
}

async function load(id: string): Promise<Mail> {
  const m = await api<MailpitMessage>(`/api/v1/message/${id}`);
  return {
    id: m.ID,
    from: m.From?.Address ?? "",
    to: (m.To ?? []).map((t) => t.Address),
    subject: m.Subject,
    html: m.HTML ?? "",
    text: m.Text ?? "",
    links: extractLinks(m.HTML ?? ""),
    date: new Date(m.Created),
    attachments: (m.Attachments ?? []).map((a) => ({ name: a.FileName, type: a.ContentType, size: a.Size })),
  };
}

export interface MailQuery {
  to: string;
  /** Substring or pattern the subject must match. */
  subject?: string | RegExp;
  /** How long to wait for the mail to arrive. Default 15 s. */
  timeoutMs?: number;
}

function subjectMatches(subject: string, wanted: string | RegExp | undefined): boolean {
  if (wanted === undefined) return true;
  return typeof wanted === "string" ? subject.includes(wanted) : wanted.test(subject);
}

/** All mails to an address, newest first. Does not wait. */
export async function mailsTo(to: string): Promise<Mail[]> {
  const found = await search(`to:"${to}"`);
  return Promise.all(found.map((m) => load(m.ID)));
}

/**
 * Wait until a mail to `to` (optionally with a matching subject) is in the
 * inbox and return the newest one. Throws with the subjects that did arrive.
 *
 *   const mail = await waitForMail({ to: email, subject: "Konto aktivieren" });
 */
export async function waitForMail(query: MailQuery): Promise<Mail> {
  const deadline = Date.now() + (query.timeoutMs ?? 15_000);
  let seen: string[] = [];
  for (;;) {
    const found = await search(`to:"${query.to}"`);
    seen = found.map((m) => m.Subject);
    const hit = found.find((m) => subjectMatches(m.Subject, query.subject));
    if (hit) return load(hit.ID);
    if (Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const wanted = query.subject === undefined ? "" : ` with subject ${String(query.subject)}`;
  throw new Error(
    `No mail to ${query.to}${wanted} arrived in Mailpit. ` +
      (seen.length ? `Subjects that did arrive: ${seen.join(" | ")}` : "Nothing arrived for that address."),
  );
}

/** Assert that no mail reaches `to` within `waitMs` (default 2 s). */
export async function expectNoMail(to: string, waitMs = 2000): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  const found = await search(`to:"${to}"`);
  if (found.length > 0) {
    throw new Error(`Expected no mail to ${to}, found: ${found.map((m) => m.Subject).join(" | ")}`);
  }
}

/** First link of a mail that matches; throws with the links it does have. */
export function mailLink(mail: Mail, pattern: string | RegExp): string {
  const hit = mail.links.find((link) =>
    typeof pattern === "string" ? link.includes(pattern) : pattern.test(link),
  );
  if (!hit) {
    throw new Error(
      `Mail "${mail.subject}" has no link matching ${String(pattern)}. Links: ${mail.links.join(" | ")}`,
    );
  }
  return hit;
}

/**
 * Map a link from a mail onto the test server.
 *
 * Mails build some links from a fixed production origin
 * (`https://<slug>.platzeo.de/…`, finding W-004). Those are rewritten to the
 * matching test host; links that already point at the test server pass
 * through. Anything else is returned unchanged so the test fails visibly.
 */
export function toTestUrl(link: string): string {
  const url = new URL(link);
  const host = url.host.toLowerCase();
  if (host === TEST_HOST || host.endsWith(`.${TEST_HOST}`)) return url.toString();
  if (host === "platzeo.de" || host === "www.platzeo.de") {
    return `${TEST_ORIGIN}${url.pathname}${url.search}${url.hash}`;
  }
  if (host.endsWith(".platzeo.de")) {
    const slug = host.slice(0, -".platzeo.de".length);
    return `http://${slug}.${TEST_HOST}${url.pathname}${url.search}${url.hash}`;
  }
  return link;
}

/**
 * Delete test mail. Without an argument every mail to an address in
 * TEST_MAIL_DOMAIN is removed; mail of the dev server stays untouched.
 */
export async function clearInbox(to?: string): Promise<void> {
  const query = to ? `to:"${to}"` : `to:${TEST_MAIL_DOMAIN}`;
  await api<unknown>(`/api/v1/search?query=${encodeURIComponent(query)}`, { method: "DELETE" });
}
