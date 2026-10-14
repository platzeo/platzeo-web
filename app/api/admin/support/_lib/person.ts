/**
 * Shared by the /api/admin/support routes: who is asking, what they send,
 * and the answer when the helpdesk cannot be asked.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { apiError } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { resolveActiveRestaurant } from "@/lib/permissions/access";
import { readSelection } from "@/lib/permissions/selection";
import { loadPerson, type SsoPerson } from "@/lib/sso/oidc";
import type { NewAttachment, RequestContext } from "@/lib/support/tickets";
import { ZammadUnavailable } from "@/lib/zammad/client";
import {
  SUPPORT_ALLOWED_TYPES,
  SUPPORT_BODY_MAX,
  SUPPORT_MAX_FILES,
  SUPPORT_MAX_FILE_BYTES,
} from "@/lib/support/topics";

export type SupportCaller = { person: SsoPerson; userId: string };

/**
 * Any signed-in person (never a device or a key) with a confirmed address.
 * Support is not a permission: everyone who can sign in may ask for help.
 */
export async function supportCaller(): Promise<SupportCaller | Response> {
  const ctx = await authorize("self");
  if (ctx instanceof Response) return ctx;
  const person = await loadPerson(ctx.user.id);
  if (!person) return apiError("UNAUTHENTICATED");
  if (!person.emailVerified) return apiError("SUPPORT_EMAIL_UNCONFIRMED");
  return { person, userId: ctx.user.id };
}

/** The 503 for a helpdesk that cannot be asked; anything else is rethrown. */
export function unavailable(err: unknown): Response {
  if (err instanceof ZammadUnavailable) {
    console.error("[support] helpdesk unavailable:", err.message);
    return apiError("SUPPORT_UNAVAILABLE");
  }
  throw err;
}

/** The ticket id of a route segment, or null. */
export function ticketId(raw: string): number | null {
  return /^\d{1,10}$/.test(raw) ? Number(raw) : null;
}

/** The restaurant the person has open, with its organisation and plan, for the team. */
export async function requestContext(caller: SupportCaller, request: Request, page: unknown): Promise<RequestContext> {
  let restaurant: RequestContext["restaurant"] = null;
  let organisation: string | null = null;
  let plan: string | null = null;
  try {
    const selection = await readSelection(caller.userId);
    const active = await resolveActiveRestaurant(
      {
        id: caller.person.id,
        email: caller.person.email,
        firstName: caller.person.firstName,
        lastName: caller.person.lastName,
        role: "",
        orgId: caller.person.orgId,
      },
      { ...selection, entry: null },
    );
    if (active.ok) {
      const r = active.access.restaurant;
      restaurant = { id: r.id, name: r.name, slug: r.slug };
      if (r.orgId) {
        const [org] = await db
          .select({ name: organisations.name, plan: organisations.plan })
          .from(organisations)
          .where(eq(organisations.id, r.orgId))
          .limit(1);
        organisation = org?.name ?? null;
        plan = org?.plan ?? null;
      }
    }
  } catch (err) {
    // The context helps the team; a request goes out without it.
    console.error("[support] context not read:", err);
  }
  const pagePath = typeof page === "string" && /^\/[\w\-/.%?=&]{0,200}$/.test(page) ? page : null;
  return {
    restaurant,
    organisation,
    plan,
    page: pagePath,
    userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
  };
}

export type BodyProblem = { field: string; message: string };

/** The message text: trimmed, not empty, not too long. */
export function readText(value: unknown, field: string, max: number, label: string): string | BodyProblem {
  if (typeof value !== "string" || value.trim().length === 0) return { field, message: `Bitte geben Sie ${label} ein.` };
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (text.length > max) return { field, message: `Bitte kürzen Sie ${label} auf höchstens ${max} Zeichen.` };
  return text;
}

/** Attachments as the admin sends them: name, type and base64 data. */
export function readAttachments(value: unknown): NewAttachment[] | BodyProblem {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return { field: "attachments", message: "Die Anhänge konnten nicht gelesen werden." };
  if (value.length > SUPPORT_MAX_FILES) {
    return { field: "attachments", message: `Bitte hängen Sie höchstens ${SUPPORT_MAX_FILES} Dateien an.` };
  }
  const out: NewAttachment[] = [];
  for (const item of value) {
    const f = item as Record<string, unknown>;
    const name = typeof f?.name === "string" ? f.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120) : "";
    const type = typeof f?.type === "string" ? f.type : "";
    const data = typeof f?.data === "string" ? f.data : "";
    if (!name || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return { field: "attachments", message: "Die Anhänge konnten nicht gelesen werden." };
    }
    if (!SUPPORT_ALLOWED_TYPES.includes(type)) {
      return { field: "attachments", message: `„${name}“: Bitte hängen Sie Bilder, PDF- oder Textdateien an.` };
    }
    const bytes = Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    if (bytes > SUPPORT_MAX_FILE_BYTES) {
      return { field: "attachments", message: `„${name}“ ist zu groß. Pro Datei gehen höchstens ${SUPPORT_MAX_FILE_BYTES / 1024 / 1024} MB.` };
    }
    out.push({ name, type, data });
  }
  return out;
}

export function isProblem(v: unknown): v is BodyProblem {
  return !!v && typeof v === "object" && "field" in v && "message" in v && !Array.isArray(v);
}

export { SUPPORT_BODY_MAX };
