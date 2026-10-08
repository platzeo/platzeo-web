import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { MarketingNav } from "./nav";
import { MarketingFooter } from "./footer";
import { BetaBanner } from "@/components/beta-banner";
import { TRIAL_DAYS } from "@/lib/billing/plans";

/*
 * The parts every marketing page is built from (DESIGN.md §7). One content
 * width (`marketing-gutter`), a three-column grid with a 2rem gap, Manrope
 * for headings and body, sentence-case extra-bold headings, flat buttons,
 * whitespace or a full-width background change between sections. No caps
 * labels above headings, no pills, no cards or dividers around content.
 */

/** Wrapper of every marketing page: font, text size and colour of the site. */
export const marketingPageClass =
  "flex min-h-screen flex-col overflow-x-clip bg-[var(--color-surface-container-lowest)] font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]";

/** Section headings (h2). The home page uses the same class. */
export const headingClass =
  "text-[clamp(1.875rem,3.3vw,2.875rem)] font-extrabold leading-[1.08] tracking-[-0.028em] text-[var(--color-on-surface)]";

/** Item headings inside a section (h3). */
export const itemHeadingClass =
  "text-xl font-bold leading-tight tracking-[-0.01em] text-[var(--color-primary)] lg:text-[1.375rem]";

/** Links inside running text. */
export const textLinkClass =
  "font-medium text-[var(--color-primary)] underline underline-offset-4 transition-opacity hover:opacity-75";

/** The flat primary button, on a light background. */
export const primaryButtonClass =
  "flex min-h-14 items-center justify-center rounded-md bg-[var(--color-primary)] px-6 text-center text-lg font-bold text-white transition-colors hover:bg-[var(--color-primary-hover)]";

/**
 * First stop of the Tab key on every page: jumps over banner and navigation
 * to the page content. Only visible while it has the focus.
 */
export function SkipLink({ target = "#inhalt" }: { target?: string }) {
  return (
    <a
      href={target}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-[var(--color-primary)] focus:px-4 focus:py-3 focus:font-display focus:text-base focus:font-bold focus:text-white"
    >
      Zum Inhalt springen
    </a>
  );
}

export function MarketingPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={marketingPageClass}>
      <SkipLink />
      <BetaBanner />
      <MarketingNav />
      <main id="inhalt" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}

/** A bold text link with an arrow: the secondary action of a section. */
export function ArrowLink({
  href,
  className = "",
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  const classes = `group inline-flex min-h-12 items-center gap-2.5 text-lg font-bold text-[var(--color-primary)] xl:text-[1.1875rem] ${className}`;
  const content = (
    <>
      {children}
      <ArrowRight className="h-5 w-5 flex-shrink-0 transition-transform group-hover:translate-x-0.5" />
    </>
  );
  // mailto: and other schemes are not routes.
  return href.startsWith("/") ? (
    <Link href={href} className={classes}>
      {content}
    </Link>
  ) : (
    <a href={href} className={classes}>
      {content}
    </a>
  );
}

/** The one primary action of the marketing site: start the trial. */
export function TrialButton({ className = "" }: { className?: string }) {
  return (
    <Link href="/signup" className={`${primaryButtonClass} ${className}`}>
      {TRIAL_DAYS} Tage kostenlos testen
    </Link>
  );
}

/**
 * Top of a page: the main heading across the grid, the introduction on the
 * first two columns, an optional action on the third.
 */
export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="marketing-gutter pb-14 pt-12 lg:pb-24 lg:pt-24">
      {/* Long German words may break (soft hyphens in the title, automatic
          hyphenation as a fallback), so the heading never widens the page. */}
      <h1 className="hyphens-auto text-[clamp(2rem,9.6vw,2.75rem)] font-extrabold leading-[1.04] tracking-[-0.032em] text-[var(--color-on-surface)] [overflow-wrap:anywhere] [hyphenate-limit-chars:10_4_4] [-webkit-hyphenate-limit-before:4] [-webkit-hyphenate-limit-after:4] sm:text-5xl lg:text-[clamp(3.25rem,4.9vw,4.5rem)] lg:leading-none">
        {title}
      </h1>
      {(subtitle || action) && (
        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-6 lg:mt-8 lg:grid-cols-3 lg:items-end">
          {subtitle && (
            <p className="max-w-[640px] text-lg leading-normal lg:col-span-2 lg:text-xl lg:leading-[1.55]">
              {subtitle}
            </p>
          )}
          {action && <div className="flex flex-col lg:items-start">{action}</div>}
        </div>
      )}
    </section>
  );
}

/**
 * A section on the grid: heading (and a short introduction) on the first
 * column, the content on the other two. `tinted` gives the section the
 * full-width background that separates it from its neighbours.
 */
export function Section({
  title,
  intro,
  id,
  tinted = false,
  sticky = false,
  className = "",
  children,
}: {
  title: React.ReactNode;
  intro?: React.ReactNode;
  id?: string;
  tinted?: boolean;
  /** Keep the heading in view while a long content column scrolls by. */
  sticky?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`marketing-gutter grid scroll-mt-24 grid-cols-1 items-start gap-x-8 gap-y-7 lg:grid-cols-3 ${
        tinted
          ? "bg-[var(--color-surface-container-low)] py-16 lg:py-28"
          : "pb-[72px] lg:pb-32"
      } ${className}`}
    >
      <div className={`flex flex-col gap-3.5 lg:gap-[18px] ${sticky ? "lg:sticky lg:top-28" : ""}`}>
        <h2 className={headingClass}>{title}</h2>
        {intro && <div className="flex flex-col gap-3">{intro}</div>}
      </div>
      <div className="min-w-0 lg:col-span-2">{children}</div>
    </section>
  );
}

/** Titled items in two columns inside the wide part of a section. */
export function ItemGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-9 sm:grid-cols-2 lg:gap-y-[52px]">{children}</div>
  );
}

export function Item({
  title,
  children,
  as: Heading = "h3",
}: {
  title: React.ReactNode;
  children: React.ReactNode;
  as?: "h2" | "h3";
}) {
  return (
    <div className="flex flex-col items-start gap-1.5 lg:gap-2">
      <Heading className={itemHeadingClass}>{title}</Heading>
      {children}
    </div>
  );
}

/**
 * Closing section of a page: what the trial is on the first two columns, the
 * button on the third.
 */
export function TrialCta({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="marketing-gutter grid grid-cols-1 items-end gap-x-8 gap-y-7 bg-[var(--color-surface-container-low)] py-16 lg:grid-cols-3 lg:py-28">
      <div className="flex flex-col gap-3.5 lg:col-span-2 lg:gap-[18px]">
        <h2 className={headingClass}>{title}</h2>
        <p className="max-w-[640px] lg:text-lg">
          {children ?? (
            <>
              Die Testphase dauert {TRIAL_DAYS} Tage, hat kein Reservierungslimit
              und braucht keine Kreditkarte.
            </>
          )}
        </p>
      </div>
      <div className="flex flex-col lg:items-start">
        <TrialButton />
      </div>
    </section>
  );
}
