/**
 * The page for somebody who is signed in but cannot connect an application:
 * who can, and the way back to the application's site with an OAuth error it
 * can handle (`access_denied`). Before, this was a bare JSON answer in the
 * middle of the flow and the application never heard that the attempt ended
 * (finding MA-05).
 */
import type { AccountUser } from "@/lib/permissions/identity";
import type { ConnectChoices } from "./connect";
import { escapeHtml, htmlResponse, noticePage } from "./pages";
import { errorCallback, wantsHtml, type AuthorizationRequest } from "./request";

function names(list: { restaurant: { name: string } }[]): string {
  const all = list.map((r) => `<strong>${escapeHtml(r.restaurant.name)}</strong>`);
  if (all.length <= 1) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")} und ${all[all.length - 1]}`;
}

/** Why nobody can be connected, as paragraphs for the page. */
export function refusalParagraphs(user: AccountUser, choices: ConnectChoices): string[] {
  const who = `Sie sind als ${escapeHtml(`${user.firstName} ${user.lastName}`.trim() || user.email)} (${escapeHtml(user.email)}) angemeldet.`;
  const otherAccount =
    "Wenn Sie ein zweites Konto haben, melden Sie sich bei Platzeo ab und starten Sie die Verbindung auf Ihrer Website erneut.";

  if (choices.refused.length === 0) {
    return [
      `${who} Dieses Konto gehört zu keinem Restaurant-Team.`,
      "Eine Website oder Anwendung kann nur verbinden, wer in einem Restaurant externe Anwendungen verbinden darf. Das sind in der Regel Inhaberinnen, Inhaber und die Restaurantleitung.",
      otherAccount,
    ];
  }

  const locked = choices.refused.filter((r) => r.reason !== "no_permission");
  const missing = choices.refused.filter((r) => r.reason === "no_permission");
  const out: string[] = [who];
  if (missing.length > 0) {
    out.push(
      `Für ${names(missing)} dürfen Sie keine externen Anwendungen verbinden. Das können Inhaberinnen, Inhaber und die Restaurantleitung. Bitten Sie eine dieser Personen, die Website zu verbinden.`,
    );
  }
  if (locked.length > 0) {
    out.push(
      `${names(locked)} ${locked.length === 1 ? "ist" : "sind"} bei Platzeo zurzeit gesperrt oder stillgelegt. Solange das so ist, lässt sich keine Anwendung verbinden. Bei Fragen hilft der Platzeo-Support.`,
    );
  }
  if (missing.length > 0) out.push(otherAccount);
  return out;
}

export function refusalResponse(
  request: Request,
  authorization: AuthorizationRequest,
  user: AccountUser,
  choices: ConnectChoices,
): Response {
  const description = "The signed-in person may not connect applications for a restaurant";
  if (!wantsHtml(request)) {
    return Response.json(
      { error: "access_denied", error_description: description, code: "FORBIDDEN" },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  return htmlResponse(
    noticePage({
      title: "Mit diesem Konto ist keine Verbindung möglich",
      paragraphs: refusalParagraphs(user, choices),
      back: {
        href: errorCallback(authorization.redirect, "access_denied", description, authorization.state),
        host: authorization.redirect.displayHost,
      },
    }),
    403,
  );
}
