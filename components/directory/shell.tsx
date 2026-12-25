import type { Metadata } from "next";
import type { GuestLang } from "@/lib/guest-language";
import { MarketingFooter } from "@/components/marketing/footer";
import { MarketingNav } from "@/components/marketing/nav";
import { SkipLink, marketingPageClass } from "@/components/marketing/page-shell";

/**
 * The guests' pages of the site: its header, footer and type, with the links
 * a guest needs, in German and English.
 */
export function DirectoryShell({
  lang,
  otherLanguage,
  children,
}: {
  lang: GuestLang;
  /** The same page in the other language. */
  otherLanguage: string;
  children: React.ReactNode;
}) {
  return (
    <div className={marketingPageClass} lang={lang}>
      {/* The root layout says lang="de"; an English page corrects the document. */}
      {lang !== "de" && (
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(lang)}` }} />
      )}
      <SkipLink lang={lang} />
      <MarketingNav guest={{ lang, otherLanguage }} />
      <main id="inhalt" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <MarketingFooter lang={lang} />
    </div>
  );
}

/** The two addresses of a page, for search engines. */
export function languages(path: string): Metadata["alternates"] {
  return { languages: { de: path, en: `${path}?lang=en`, "x-default": path } };
}
