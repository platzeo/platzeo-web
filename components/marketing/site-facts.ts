/**
 * What the public pages say only once it is true. The pages are built without
 * a database, so they start without it and look again every five minutes.
 */
import { unstable_cache } from "next/cache";
import { allListed } from "@/lib/directory/entries";
import { paymentsConfigured } from "@/lib/payments/config";

export type SiteFacts = {
  /** Restaurants are listed under /restaurants. */
  directory: boolean;
  /** Guests can leave a card or a deposit. */
  noShowProtection: boolean;
};

export const siteFacts = unstable_cache(
  async (): Promise<SiteFacts> => ({
    directory:
      process.env.NEXT_PHASE !== "phase-production-build" &&
      (await allListed()
        .then((listed) => listed.length > 0)
        .catch(() => false)),
    noShowProtection: paymentsConfigured(),
  }),
  ["site-facts"],
  { revalidate: 300 },
);
