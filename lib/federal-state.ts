/**
 * The federal states and the one a restaurant is in, for its public
 * holidays. The owner's choice counts; until there is one, the postal code
 * decides where it can.
 *
 * Pure: the settings page, the booking routes and the tests use it.
 */

export const FEDERAL_STATES = {
  BW: "Baden-Württemberg",
  BY: "Bayern",
  BE: "Berlin",
  BB: "Brandenburg",
  HB: "Bremen",
  HH: "Hamburg",
  HE: "Hessen",
  MV: "Mecklenburg-Vorpommern",
  NI: "Niedersachsen",
  NW: "Nordrhein-Westfalen",
  RP: "Rheinland-Pfalz",
  SL: "Saarland",
  SN: "Sachsen",
  ST: "Sachsen-Anhalt",
  SH: "Schleswig-Holstein",
  TH: "Thüringen",
} as const;

export type FederalState = keyof typeof FEDERAL_STATES;

export const FEDERAL_STATE_CODES = Object.keys(FEDERAL_STATES) as [FederalState, ...FederalState[]];

export function isFederalState(value: unknown): value is FederalState {
  return typeof value === "string" && Object.hasOwn(FEDERAL_STATES, value);
}

// Postal codes that lie in one state, made from the streets of OpenPLZ
// (OpenStreetMap) and compared with GeoNames, December 2026. Codes do not
// follow the borders. One with streets in two states is in no range, however
// few they are on one side, and neither is one the two sources disagree on:
// such a code gives no answer.
const POSTCODES: Record<FederalState, string> = {
  BW: "68159-68309 68526-68549 68723-69234 69242-69259 69427-69429 69436-69469 69493-69502 69514 70173-76709 77652-79879 88045-88099 88147 88212-88299 88317-89079 89129-89160 89168-89198 89518-89619 97877 97900 97922-97999",
  BY: "63739-63939 80331-87789 88131-88145 88149-88179 89231-89447 90402-96489 97070-97859 97892 97901-97909",
  BE: "10115-12520 12522-12527 12555-14199",
  BB: "01945-01998 03042-03253 04895-04938 12529 14467-14712 14727-15566 15711-16949 17268-17291 17326 19309-19348",
  HB: "27568-27580 28195-28779",
  HH: "20095-21037 21073-21149 22041-22111 22115-22143 22147-22455 22459-22769 27499",
  HE: "34117-34329 34359-34379 34388-34399 34454-36399 37213-37299 55246-55252 60310-63699 64283-64625 64653-64753 64756-65388 65396-65556 65589-65620 65627 65719-65936 68519 68623-68649 69239 69483-69488 69509 69517-69518",
  MV: "17033-17258 17309-17322 17328-17335 17348-19260 19288-19306 19370-19417 23923-23999",
  NI: "21217-21449 21522 21614-21789 26121-27478 27607-27809 28790-29399 29439-31868 34346-34355 37073-37199 37412-37649 37691 37697-38479 38518-38729 48455-48465 48480 48488 48499-48531 49074-49413 49424-49459 49565-49849",
  NW: "32049-32351 32369-32457 32479-33829 34414 34434-34439 37671-37688 37696 40210-48432 48477 48485 48493-48496 48565-48739 49477-49549 50126-51597 51643-53359 53604 53639-53949 57072-57299 57334-57489 58089-59964",
  RP: "51598 53424-53579 53619 54290-55239 55257-56869 57518-57648 65558-65582 65623-65626 65629 66482-66509 66849-67829 76726-76891",
  SL: "66111-66459 66538-66839",
  SN: "01067-01936 02625-02999 04103-04575 04643-04651 04668-04889 07952 07985 08056-09669",
  ST: "06108-06543 06618-06925 29410-29416 38486-38489 38820-39649",
  SH: "21465-21521 21524-21529 22844-23919 24103-25999 27498",
  TH: "04600-04610 04617-04639 06556-06567 06577 07318-07907 07922-07950 07955-07980 07987 36404-36469 37308-37359 96515-96528 98527-99998",
};

/** The state a German postal code lies in, or null when the code alone does not say. */
export function stateOfPostcode(postcode: string): FederalState | null {
  if (!/^\d{5}$/.test(postcode)) return null;
  for (const state of FEDERAL_STATE_CODES) {
    for (const range of POSTCODES[state].split(" ")) {
      const [from, to = from] = range.split("-");
      if (from <= postcode && postcode <= to) return state;
    }
  }
  return null;
}

export interface RestaurantPlace {
  federalState?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
}

/**
 * The state whose holidays apply to a restaurant: the one its owner chose,
 * else the one its postal code lies in. null: not known, only the holidays
 * of the whole country apply. undefined: not in Germany, none apply.
 */
export function stateOfRestaurant(place: RestaurantPlace): FederalState | null | undefined {
  if (place.country && place.country.toUpperCase() !== "DE") return undefined;
  if (isFederalState(place.federalState)) return place.federalState;
  // The code stands in either field: "Kirchgasse 3, 65185 Wiesbaden" or "65185 Wiesbaden".
  const postcode = /\b\d{5}\b/.exec(`${place.city ?? ""} ${place.address ?? ""}`)?.[0];
  return postcode ? stateOfPostcode(postcode) : null;
}
