/**
 * CleverReach (https://developers.cleverreach.com/docs, read 2026-12-24).
 * The restaurant creates an OAuth app in its account (Extras, REST API) and
 * enters its id and secret; we get a token with them for each run.
 *
 * What is chosen is a flow of the kind "subscribe": it names the group and
 * has the confirmation mail. The forms that did this before are switched
 * off, and accounts made since September 2026 have only flows. The receiver
 * is added inactive, and the flow sends the mail that activates it.
 */
import type { NewsletterService } from "./newsletter-service";
import { ServiceError, allPages, refusing, rows, serviceRequest, unclear, type ServiceAnswer } from "./service-request";

const base = () => process.env.CLEVERREACH_API_URL || "https://rest.cleverreach.com";
const SUBSCRIBE = /^subscribe/;

async function token(credentials: Record<string, string>): Promise<string> {
  const { status, body } = await serviceRequest("CleverReach", `${base()}/oauth/token.php`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}` },
    json: { grant_type: "client_credentials" },
  });
  const value = (body as { access_token?: unknown } | null)?.access_token;
  if (status !== 200 || typeof value !== "string") {
    throw new ServiceError("connection", "CleverReach nimmt Client-ID und Client-Secret nicht an.");
  }
  return value;
}

async function call(bearer: string, method: string, path: string, json?: unknown): Promise<ServiceAnswer> {
  const answer = await serviceRequest("CleverReach", `${base()}${path}`, { method, headers: { Authorization: `Bearer ${bearer}` }, json });
  if (answer.status === 401 || answer.status === 403) {
    throw new ServiceError("connection", "CleverReach erlaubt der App den Zugriff nicht. Sie braucht die Rechte „Empfänger“ und „Formulare“.");
  }
  return answer;
}

const receiver = (group: string, email: string) => `/v3/groups/${encodeURIComponent(group)}/receivers/${encodeURIComponent(email)}`;

async function groupOf(bearer: string, flow: string): Promise<string> {
  const { status, body } = await call(bearer, "GET", `/flow/flow/${encodeURIComponent(flow)}`);
  const group = (body as { setup?: { groupid?: unknown } } | null)?.setup?.groupid;
  if (status !== 200 || !group) {
    throw new ServiceError("connection", "CleverReach findet das Anmeldeformular oder dessen Empfängerliste nicht. Bitte wählen Sie es neu.");
  }
  return String(group);
}

export const cleverreach: NewsletterService = {
  fields: ["clientId", "clientSecret"],
  async check(credentials) {
    await token(credentials);
  },
  async choices(credentials) {
    const { body } = await call(await token(credentials), "GET", "/flow/flow");
    const lists = rows(body)
      .filter((f) => SUBSCRIBE.test(String(f.playbook ?? "")))
      .map((f) => ({ id: String(f.id), name: String(f.name ?? f.id) }));
    return {
      lists,
      problem: lists.length === 0 ? "In CleverReach gibt es noch kein Anmeldeformular. Legen Sie dort eines mit Bestätigungs-E-Mail an." : undefined,
    };
  },
  async send(credentials, settings, person, returnUrl) {
    const bearer = await token(credentials);
    const group = await groupOf(bearer, settings.list);
    const known = await call(bearer, "GET", receiver(group, person.email));
    if (known.status === 200 && (known.body as { active?: unknown } | null)?.active === true) return group;
    if (known.status !== 200 && known.status !== 404) throw unclear("CleverReach");
    if (known.status === 404) {
      const added = await call(bearer, "POST", `/v3/groups/${encodeURIComponent(group)}/receivers`, {
        email: person.email,
        registered: Math.floor(Date.now() / 1000),
        activated: 0,
        source: "platzeo",
        global_attributes: { firstname: person.firstName, lastname: person.lastName },
      });
      if (added.status >= 300) {
        if (/invalid[^.]{0,20}(?:e-?mail|address)/i.test(JSON.stringify(added.body))) {
          throw new ServiceError("contact", "CleverReach nimmt die Adresse eines Gastes nicht an.");
        }
        console.error(`[newsletter] CleverReach answered ${added.status} to a new receiver`);
        throw refusing("CleverReach");
      }
    }
    // Where the guest signed up. Not the IP address and the browser, which
    // CleverReach would take too: the restaurant gets name and address only.
    const asked = await call(bearer, "POST", `/flow/flow/${encodeURIComponent(settings.list)}/send`, {
      receiver_id: person.email,
      doidata: { referer: returnUrl },
    });
    if (asked.status >= 300) throw new ServiceError("connection", "CleverReach hat die Bestätigungs-E-Mail nicht verschickt. Bitte prüfen Sie das Anmeldeformular dort.");
    return group;
  },
  // A receiver belongs to one group: off the list and deleted are the same.
  async takeBack(credentials, settings, { email, listId }) {
    const bearer = await token(credentials);
    const { status } = await call(bearer, "DELETE", receiver(listId ?? (await groupOf(bearer, settings.list)), email));
    if (status >= 300 && status !== 404) throw new ServiceError("retry", "CleverReach hat eine Abmeldung nicht angenommen.");
  },
  // Inactive receivers with the time they left, in seconds. One who never
  // confirmed is inactive too and has none.
  async unsubscribed(credentials, settings, lists, since) {
    const bearer = await token(credentials);
    const chosen = await groupOf(bearer, settings.list);
    const found = [];
    for (const listId of new Set([chosen, ...lists])) {
      const receivers = await allPages("CleverReach", 1000, async (n) => {
        const { status, body } = await call(bearer, "GET", `/v3/groups/${encodeURIComponent(listId)}/receivers?type=inactive&pagesize=1000&page=${n}`);
        if (status === 404 && listId !== chosen) return []; // An earlier group that is gone.
        return status === 200 ? body : null;
      });
      for (const r of receivers) {
        const seconds = Number(r.deactivated);
        if (!(seconds > 0) || typeof r.email !== "string") continue;
        const at = new Date(seconds * 1000);
        if (!since || at >= since) found.push({ email: r.email.toLowerCase(), at, listId });
      }
    }
    return found;
  },
};
