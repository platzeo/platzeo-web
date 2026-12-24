/**
 * Brevo (https://developers.brevo.com/reference, read 2026-12-24). The key is
 * a v3 API key. The double opt-in mail is a template of the restaurant's
 * account that has the tag "optin"; Brevo creates the contact when the guest
 * has clicked the link in it.
 */
import type { Choice, NewsletterService } from "./newsletter-service";
import { ServiceError, rows, serviceRequest, type ServiceAnswer } from "./service-request";

const base = () => process.env.BREVO_API_URL || "https://api.brevo.com/v3";

async function call(credentials: Record<string, string>, method: string, path: string, json?: unknown): Promise<ServiceAnswer> {
  const answer = await serviceRequest("Brevo", `${base()}${path}`, { method, headers: { "api-key": credentials.key }, json });
  if (answer.status === 401 || answer.status === 403) {
    const reason = String((answer.body as { message?: unknown } | null)?.message ?? "");
    throw new ServiceError(
      "connection",
      /\bIP\b/.test(reason)
        ? "Brevo lässt unseren Server nicht zu. Schalten Sie in Brevo unter „Sicherheit“ die Sperre für unbekannte IP-Adressen bei API-Schlüsseln aus."
        : "Brevo nimmt den API-Schlüssel nicht an.",
    );
  }
  return answer;
}

const named = (list: Record<string, unknown>[]): Choice[] => list.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) }));

async function lists(credentials: Record<string, string>): Promise<Choice[]> {
  const all: Choice[] = [];
  for (let offset = 0; offset < 1000; offset += 50) {
    const page = named(rows((await call(credentials, "GET", `/contacts/lists?limit=50&offset=${offset}`)).body, "lists"));
    all.push(...page);
    if (page.length < 50) break;
  }
  return all;
}

export const brevo: NewsletterService = {
  fields: ["key"],
  async check(credentials) {
    const { status } = await call(credentials, "GET", "/account");
    if (status !== 200) throw new ServiceError("connection", "Brevo nimmt den API-Schlüssel nicht an.");
  },
  async choices(credentials) {
    const [found, templates] = await Promise.all([
      lists(credentials),
      call(credentials, "GET", "/smtp/templates?templateStatus=true&limit=1000"),
    ]);
    const optIn = named(rows(templates.body, "templates").filter((t) => String(t.tag ?? "").toLowerCase() === "optin"));
    return {
      lists: found,
      templates: optIn,
      problem:
        found.length === 0
          ? "In Brevo gibt es noch keine Liste. Legen Sie dort unter „Kontakte“ eine an."
          : optIn.length === 0
            ? "In Brevo fehlt die E-Mail, mit der Gäste ihre Anmeldung bestätigen. Legen Sie dort unter „Templates“ eine aktive Vorlage mit dem Tag „optin“ und einem Button zu {{ doubleoptin }} an."
            : undefined,
    };
  },
  async send(credentials, settings, person, returnUrl) {
    const listId = Number(settings.list);
    const known = await call(credentials, "GET", `/contacts/${encodeURIComponent(person.email)}?identifierType=email_id`);
    const contact = known.body as { listIds?: unknown; emailBlacklisted?: unknown } | null;
    if (known.status === 200 && Array.isArray(contact?.listIds) && contact.listIds.includes(listId) && contact.emailBlacklisted !== true) {
      return settings.list;
    }
    const ask = (withName: boolean) =>
      call(credentials, "POST", "/contacts/doubleOptinConfirmation", {
        email: person.email,
        // The names of the attributes in a German and in an English account.
        ...(withName ? { attributes: { VORNAME: person.firstName, NACHNAME: person.lastName, FIRSTNAME: person.firstName, LASTNAME: person.lastName } } : {}),
        includeListIds: [listId],
        templateId: Number(settings.template),
        redirectionUrl: returnUrl,
      });
    let { status, body } = await ask(true);
    // An account without these attributes: the address alone will do.
    if (status === 400 && /attribute/i.test(String((body as { message?: unknown } | null)?.message ?? ""))) ({ status, body } = await ask(false));
    if (status >= 200 && status < 300) return settings.list;
    const { code, message } = (body ?? {}) as { code?: unknown; message?: unknown };
    if (/email/i.test(String(message ?? "")) && !/template/i.test(String(message ?? ""))) {
      throw new ServiceError("contact", "Brevo nimmt die Adresse eines Gastes nicht an.");
    }
    console.error(`[newsletter] Brevo answered ${status} (${String(code ?? "no code")})`);
    throw new ServiceError("connection", "Brevo findet die Liste oder die Bestätigungs-Vorlage nicht. Bitte wählen Sie sie neu.");
  },
  async takeBack(credentials, settings, { email, listId: putOn }, erased) {
    const listId = putOn ?? settings.list;
    const path = `/contacts/${encodeURIComponent(email)}?identifierType=email_id`;
    const { status, body } = await call(credentials, "GET", path);
    if (status !== 200) return;
    const listIds = ((body as { listIds?: unknown }).listIds as unknown[] | undefined) ?? [];
    if (!erased || listIds.some((id) => String(id) !== listId)) {
      // On other lists of the restaurant too: those are not ours to touch.
      if (!listIds.some((id) => String(id) === listId)) return;
      const removed = await call(credentials, "POST", `/contacts/lists/${encodeURIComponent(listId)}/contacts/remove`, { emails: [email] });
      if (removed.status < 300 || removed.status === 404) return;
      throw new ServiceError("retry", "Brevo hat eine Abmeldung nicht angenommen.");
    }
    const deleted = await call(credentials, "DELETE", path);
    if (deleted.status >= 300 && deleted.status !== 404) throw new ServiceError("retry", "Brevo hat eine Löschung nicht angenommen.");
  },
};
