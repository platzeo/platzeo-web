/**
 * Mailchimp (https://mailchimp.com/developer/marketing/api, read
 * 2026-12-24). The key ends with the data centre of the account, "…-us21",
 * which is the host. A member set to "pending" gets Mailchimp's own
 * confirmation mail.
 */
import { createHash } from "node:crypto";
import type { NewsletterService } from "./newsletter-service";
import { ServiceError, allPages, refusing, rows, serviceRequest, unclear, type ServiceAnswer } from "./service-request";

const KEY = /^[0-9a-zA-Z_-]{16,100}-([a-z]{2,4}\d{1,3})$/;

async function call(credentials: Record<string, string>, method: string, path: string, json?: unknown): Promise<ServiceAnswer> {
  const centre = KEY.exec(credentials.key)?.[1];
  if (!centre) throw new ServiceError("connection", "Der API-Schlüssel von Mailchimp endet mit einem Kürzel wie „-us21“. Bitte kopieren Sie ihn vollständig.");
  const base = process.env.MAILCHIMP_API_URL || `https://${centre}.api.mailchimp.com/3.0`;
  const answer = await serviceRequest("Mailchimp", `${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${credentials.key}` },
    json,
  });
  if (answer.status === 401 || answer.status === 403) {
    throw new ServiceError("connection", "Mailchimp nimmt den API-Schlüssel nicht an.");
  }
  return answer;
}

const member = (listId: string, email: string) =>
  `/lists/${encodeURIComponent(listId)}/members/${createHash("md5").update(email.toLowerCase()).digest("hex")}`;

/** The status of the member, or null when Mailchimp does not know the address. */
async function statusOf(credentials: Record<string, string>, path: string): Promise<string | null> {
  const { status, body } = await call(credentials, "GET", `${path}?fields=status`);
  if (status === 404) return null;
  const value = (body as { status?: unknown } | null)?.status;
  if (status !== 200 || typeof value !== "string") throw unclear("Mailchimp");
  return value;
}

export const mailchimp: NewsletterService = {
  fields: ["key"],
  async check(credentials) {
    const { status } = await call(credentials, "GET", "/ping");
    if (status !== 200) throw new ServiceError("connection", "Mailchimp nimmt den API-Schlüssel nicht an.");
  },
  async choices(credentials) {
    const { body } = await call(credentials, "GET", "/lists?count=1000&fields=lists.id,lists.name");
    const lists = rows(body, "lists").map((l) => ({ id: String(l.id), name: String(l.name ?? l.id) }));
    return { lists, problem: lists.length === 0 ? "In Mailchimp gibt es noch keine Zielgruppe." : undefined };
  },
  async send(credentials, settings, person) {
    const path = member(settings.list, person.email);
    // "pending" would take somebody who is subscribed off the list until they confirm again.
    if ((await statusOf(credentials, path)) === "subscribed") return settings.list;
    const { status, body } = await call(credentials, "PUT", `${path}?skip_merge_validation=true`, {
      email_address: person.email,
      status_if_new: "pending",
      status: "pending",
      merge_fields: { FNAME: person.firstName, LNAME: person.lastName },
    });
    if (status === 200) return settings.list;
    if (status === 404) throw new ServiceError("connection", "Mailchimp findet die Zielgruppe nicht. Bitte wählen Sie sie neu.");
    const { title, detail } = (body ?? {}) as { title?: unknown; detail?: unknown };
    // Addresses that were deleted for good or are locked after an
    // unsubscribe come back only through a form of Mailchimp's own.
    if (/forgotten email|compliance state/i.test(String(title)) || /valid email|fake or invalid/i.test(String(detail))) {
      throw new ServiceError("contact", "Mailchimp nimmt die Adresse eines Gastes nicht an.");
    }
    console.error(`[newsletter] Mailchimp answered ${status} (${String(title ?? "no title")})`);
    throw refusing("Mailchimp");
  },
  async takeBack(credentials, settings, { email, listId }, erased) {
    const path = member(listId ?? settings.list, email);
    const state = await statusOf(credentials, path);
    if (state === null || (!erased && !["subscribed", "pending"].includes(state))) return;
    const { status } = erased
      ? await call(credentials, "POST", `${path}/actions/delete-permanent`)
      : await call(credentials, "PATCH", path, { status: "unsubscribed" });
    if (status >= 300 && status !== 404) throw new ServiceError("retry", "Mailchimp hat eine Abmeldung nicht angenommen.");
  },
  async unsubscribed(credentials, settings, lists, since) {
    const found = [];
    for (const listId of new Set([settings.list, ...lists])) {
      const query = `status=unsubscribed&count=1000&fields=members.email_address,members.last_changed${since ? `&unsubscribed_since=${encodeURIComponent(since.toISOString())}` : ""}`;
      const members = await allPages("Mailchimp", 1000, async (n) => {
        const { status, body } = await call(credentials, "GET", `/lists/${encodeURIComponent(listId)}/members?${query}&offset=${n * 1000}`);
        if (status === 404 && listId !== settings.list) return []; // An earlier list that is gone.
        if (status === 404) throw new ServiceError("connection", "Mailchimp findet die Zielgruppe nicht. Bitte wählen Sie sie neu.");
        return status === 200 ? (body as { members?: unknown } | null)?.members : null;
      });
      for (const m of members) {
        const at = new Date(String(m.last_changed));
        if (typeof m.email_address === "string" && !Number.isNaN(at.getTime())) found.push({ email: m.email_address.toLowerCase(), at, listId });
      }
    }
    return found;
  },
};
