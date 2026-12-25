import { MarketingFooter } from "./footer";
import { MarketingNav } from "./nav";
import { SkipLink, marketingPageClass } from "./page-shell";

/** The frame of every marketing page. Apart from page-shell.tsx: its footer reads the database, and client components use the parts there. */
export function MarketingPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={marketingPageClass}>
      <SkipLink />
      <MarketingNav />
      <main id="inhalt" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}
