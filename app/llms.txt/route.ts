import { LOYALTY_ADDON, PLAN_LIST, RESERVATION_PACK, TRIAL_DAYS, VAT_INCLUDED } from "@/lib/billing/plans";
import { euro, quotaText, restaurantsText } from "@/lib/billing/plan-texts";
import { guestOrigin } from "@/lib/custom-domain/active";
import { cuisineNames } from "@/lib/directory/cuisines";
import { allListed, townsOf } from "@/lib/directory/entries";
import { bookingLink, restaurantPath } from "@/lib/directory/search";
import { townTitle } from "@/lib/directory/texts";
import { appBaseUrl } from "@/lib/security";

export const dynamic = "force-dynamic";

/** A restaurant's text in a line of the list: no line breaks, no brackets. */
const plain = (text: string) => text.replace(/[\s[\]()]+/g, " ").trim();

/**
 * GET /llms.txt (https://llmstxt.org): what the site is, for programs that
 * read it, with the directory of the restaurants. Root host only.
 */
export async function GET() {
  const base = appBaseUrl();
  const towns = townsOf(await allListed());
  const lines = [
    "# platzeo",
    "",
    "> Reservierungssystem für Restaurants: eigene Buchungsseite, Tischplan, Website-Widget, App für das Team. Gäste reservieren direkt beim Restaurant.",
    "",
    "## Für Restaurants",
    "",
    `- [Funktionen](${base}/features)`,
    `- [Integrationen](${base}/integrationen)`,
    `- [WordPress-Plugin](${base}/wordpress-plugin)`,
    `- [Preise](${base}/preise): alle Funktionen in jedem Tarif, monatlich kündbar, keine Provision auf Reservierungen, ${TRIAL_DAYS} Tage kostenlos testen. Alle Preise ${VAT_INCLUDED}`,
    ...PLAN_LIST.map((plan) => `  - ${plan.name}: ${euro(plan.priceCents)} im Monat, ${restaurantsText(plan)}, ${quotaText(plan)}`),
    `  - Dazu buchbar: ${LOYALTY_ADDON.name} ${euro(LOYALTY_ADDON.priceCents)} im Monat, ${RESERVATION_PACK.name} einmalig ${euro(RESERVATION_PACK.priceCents)}`,
    `- [Tarif-Finder](${base}/tarif-finder)`,
    `- [Von einem anderen System wechseln](${base}/wechseln)`,
    `- [Dokumentation](${base}/dokumentation)`,
    `- [API-Referenz](${base}/api-referenz), [OpenAPI](${base}/api/v1/openapi.json)`,
    `- [KI-Assistent über MCP](${base}/dokumentation/ki-assistent)`,
    `- [Support](${base}/support)`,
    `- [Über uns](${base}/ueber-uns)`,
    "",
    "## Tisch finden",
    "",
    `- [Suche](${base}/restaurants): ${base}/restaurants?suche={Ort, Name oder Küche}&datum={JJJJ-MM-TT}&zeit={HH:MM}&personen={Anzahl}`,
    `- [Freie Zeiten als JSON](${base}/api/directory/times): ?restaurants={slug},{slug}&date={JJJJ-MM-TT}&time={HH:MM}&partySize={Anzahl}, höchstens 12 Restaurants je Anfrage. Der slug ist der letzte Teil der Adresse eines Restaurants.`,
  ];
  for (const town of towns) {
    lines.push("", `### ${plain(townTitle(town, "de"))}`, "");
    for (const entry of town.entries) {
      const about = [cuisineNames(entry.cuisines, "de").join(", "), entry.street].map(plain).join(". ");
      const book = bookingLink(await guestOrigin(entry.slug), { lang: "de" });
      lines.push(`- [${plain(entry.name)}](${base}${restaurantPath(entry)}): ${about}. [Reservieren](${book})`);
    }
  }
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
