/**
 * Layout of the legal pages (AGB, Datenschutz, Impressum): each numbered
 * section has its heading on the first column of the marketing grid and its
 * text on the other two. Only the presentation lives here; the wording is in
 * the pages.
 */

export type LegalSection = { title: string; body: React.ReactNode };

/** Links inside the legal texts. */
export const legalLinkClass =
  "text-[var(--color-primary)] underline underline-offset-2 [overflow-wrap:anywhere]";

export function LegalSections({ sections }: { sections: LegalSection[] }) {
  return (
    <div className="marketing-gutter flex flex-col gap-12 pb-[72px] lg:gap-16 lg:pb-32">
      {sections.map(({ title, body }) => (
        <section
          key={title}
          className="grid grid-cols-1 items-start gap-x-8 gap-y-3 lg:grid-cols-3"
        >
          <h2 className="hyphens-auto text-[1.375rem] font-extrabold leading-tight tracking-[-0.018em] text-[var(--color-on-surface)] [overflow-wrap:anywhere] [hyphenate-limit-chars:10_4_4] [-webkit-hyphenate-limit-before:4] [-webkit-hyphenate-limit-after:4] lg:text-2xl">
            {title}
          </h2>
          <div className="min-w-0 max-w-[720px] text-base leading-[1.65] [overflow-wrap:anywhere] lg:col-span-2">
            {body}
          </div>
        </section>
      ))}
    </div>
  );
}
