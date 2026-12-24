/**
 * Formatting and wording shared by the platform overview and the platform
 * billing page. No server imports: client components use this file.
 */
import { formatEur } from "@/lib/billing/plans";
import { followSetupDemand } from "@/lib/two-factor/client";
import type { GateClosedReason } from "@/lib/billing/gate";
import type { ChurnKind, NextDateKind, PlatformOrganisation } from "@/lib/platform/overview";

const TZ = "Europe/Berlin";

const dateFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: TZ,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const dateTimeFormat = new Intl.DateTimeFormat("de-DE", {
  timeZone: TZ,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const isoDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "09.10.2026" in Berlin time; "–" without a date. */
export function fmtDate(value: string | null | undefined): string {
  return value ? dateFormat.format(new Date(value)) : "–";
}

/** "09.10.2026, 23:59" in Berlin time. */
export function fmtDateTime(value: string | null | undefined): string {
  return value ? dateTimeFormat.format(new Date(value)) : "–";
}

/** Berlin calendar day (YYYY-MM-DD) of an instant, for date inputs. */
export function berlinDay(value: string | Date): string {
  return isoDayFormat.format(typeof value === "string" ? new Date(value) : value);
}

/** "09.10.2026" for a YYYY-MM-DD string. */
export function fmtDay(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}.${m}.${y}`;
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** "heute", "gestern", "vor 12 Tagen", "morgen", "in 9 Tagen" by Berlin calendar days. */
export function fmtRelativeDay(value: string | null | undefined, now: string | Date): string {
  if (!value) return "";
  const diff = dayNumber(berlinDay(value)) - dayNumber(berlinDay(now));
  if (diff === 0) return "heute";
  if (diff === -1) return "gestern";
  if (diff === 1) return "morgen";
  return diff < 0 ? `vor ${-diff} Tagen` : `in ${diff} Tagen`;
}

export const fmtEur = formatEur;

/** "1 Abonnement" / "3 Abonnements". */
export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString("de-DE")} ${n === 1 ? one : many}`;
}

const PAUSED_REASON: Record<string, string> = {
  trial_expired: "Testphase abgelaufen",
  payment_failed: "Zahlung ausgefallen",
  subscription_ended: "Abonnement beendet",
  stripe_paused: "bei Stripe pausiert",
};

export function pausedReasonText(reason: string | null | undefined): string {
  return (reason && PAUSED_REASON[reason]) || "";
}

type StatusInput = Pick<
  PlatformOrganisation,
  "status" | "exempt" | "cancelAtPeriodEnd" | "pausedReason" | "hasLiveSubscription"
>;

/** The billing status in words. `exempt` wins over everything else. */
export function statusText(org: StatusInput): string {
  if (org.exempt) return "Freigestellt";
  switch (org.status) {
    case "trialing":
      return "Testphase";
    case "active":
      if (!org.hasLiveSubscription) return "Aktiv ohne Abonnement";
      return org.cancelAtPeriodEnd ? "Aktiv, gekündigt" : "Aktiv";
    case "past_due":
      return "Zahlung offen";
    case "paused": {
      const reason = pausedReasonText(org.pausedReason);
      return reason ? `Pausiert: ${reason}` : "Pausiert";
    }
    case "cancelled":
      return "Gekündigt";
    default:
      return org.status;
  }
}

/** Colour of the status dot. Always shown next to the status in words. */
export function statusDot(org: StatusInput): string {
  if (org.exempt) return "bg-[var(--color-tertiary)]";
  switch (org.status) {
    case "active":
      return "bg-[var(--color-status-confirmed)]";
    case "trialing":
      return "bg-[var(--color-status-seated)]";
    case "past_due":
      return "bg-[var(--color-status-pending)]";
    case "paused":
      return "bg-[var(--color-status-no-show)]";
    default:
      return "bg-[var(--color-status-cancelled)]";
  }
}

const NEXT_DATE: Record<NextDateKind, string> = {
  charge: "Nächste Abbuchung",
  ends: "Endet am",
  trial_ends: "Testphase endet",
  pauses: "Online-Buchung pausiert am",
  paused_since: "Pausiert seit",
  ended_since: "Beendet seit",
  none: "",
};

/** "Nächste Abbuchung 20.10.2026"; "Keine Abbuchung" when nothing is due. */
export function nextDateText(next: PlatformOrganisation["next"]): string {
  if (next.kind === "none" || !next.at) return "Keine Abbuchung";
  return `${NEXT_DATE[next.kind]} ${fmtDate(next.at)}`;
}

const GATE_REASON: Record<GateClosedReason, string> = {
  archived: "archiviert",
  setup: "in Einrichtung, noch nicht eingeschaltet",
  restaurant_off: "vom Restaurant abgeschaltet",
  platform_lock: "von der Plattform gesperrt",
  paused: "Organisation pausiert",
  over_plan_limit: "über dem Tariflimit",
  quota: "Kontingent aufgebraucht",
};

export function gateReasonText(reason: GateClosedReason, pausedReason?: string | null): string {
  if (reason === "paused") {
    const why = pausedReasonText(pausedReason);
    return why ? `Organisation pausiert (${why})` : GATE_REASON.paused;
  }
  return GATE_REASON[reason];
}

const CHURN_KIND: Record<ChurnKind, string> = {
  cancelled: "Abonnement beendet",
  scheduled: "Gekündigt zum Periodenende",
  payment_failed: "Pausiert nach Zahlungsausfall",
  trial_expired: "Testphase ohne Abonnement beendet",
};

export function churnKindText(kind: ChurnKind): string {
  return CHURN_KIND[kind];
}

const RESTAURANT_STATUS: Record<string, string> = {
  active: "aktiv",
  trial: "Testphase",
  setup: "in Einrichtung",
  suspended: "gesperrt",
  archived: "archiviert",
};

export function restaurantStatusText(status: string): string {
  return RESTAURANT_STATUS[status] ?? status;
}

/** A refused request: the server's message and the HTTP status. */
export class PlatformRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PlatformRequestError";
  }
}

/** Fetch JSON from an API route; rejects with a `PlatformRequestError`. */
export async function platformRequest<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; json?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.json === undefined ? "GET" : "POST"),
      credentials: "include",
      headers: init.json === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
      cache: "no-store",
    });
  } catch {
    throw new PlatformRequestError("Der Server ist nicht erreichbar. Bitte versuchen Sie es erneut.", 0);
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return body as T;
  if (body && typeof body === "object") followSetupDemand((body as { code?: unknown }).code);
  const message =
    body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
      ? (body as { error: string }).error
      : `Die Anfrage ist fehlgeschlagen (${res.status}).`;
  throw new PlatformRequestError(message, res.status);
}
