import { Sparkles, ArrowRight } from "lucide-react";
import { rootOrigin } from "@/lib/restaurant-url";
import { FOUNDING_PARTNER_DISCOUNT } from "@/lib/billing/plans";

/**
 * Marketing-only founding-partner promo (owner's decision W-020 / M-019:
 * the founding-partner discount is the offer for new restaurants; no free
 * beta). It links to the explanation on the pricing page. Rendered by
 * MarketingPageShell and the home
 * page, NOT from the root layout: on tenant subdomains usePathname() is "/"
 * so a pathname-based opt-out cannot tell a restaurant booking page (or the
 * embed iframe) apart from the marketing home page.
 */
export function BetaBanner() {
  return (
    <div className="bg-[var(--color-primary)] font-display text-white">
      <a
        href={`${rootOrigin()}/preise#gruendungspartner`}
        className="marketing-gutter group flex min-h-11 items-center justify-center gap-2 py-2.5 text-center text-[0.8125rem] leading-snug transition-opacity hover:opacity-90 md:text-sm"
      >
        <Sparkles className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
        <span>
          <span className="font-semibold">Jetzt Gründungspartner werden:</span>{" "}
          <span className="text-white/90">
            Gründungspartner zahlen {FOUNDING_PARTNER_DISCOUNT} weniger für ihren
            Tarif, solange ihr Abonnement läuft.
          </span>
        </span>
        <ArrowRight
          className="w-3.5 h-3.5 flex-shrink-0 transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </a>
    </div>
  );
}
