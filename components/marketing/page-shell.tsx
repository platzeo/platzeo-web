import { MarketingNav } from "./nav";
import { MarketingFooter } from "./footer";
import { BetaBanner } from "@/components/beta-banner";

export function MarketingPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <BetaBanner />
      <MarketingNav />
      <main className="flex-1">{children}</main>
      <MarketingFooter />
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
}) {
  return (
    <section className="bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
      <div className="max-w-4xl mx-auto px-6 pt-20 pb-16 text-center space-y-5">
        {eyebrow && (
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)]">
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-4xl md:text-5xl font-bold text-[var(--color-on-surface)] leading-[1.1]">
          {title}
        </h1>
        {subtitle && (
          <p className="text-lg text-[var(--color-on-surface-variant)] max-w-2xl mx-auto leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
    </section>
  );
}

export function Prose({ children }: { children: React.ReactNode }) {
  return (
    <section className="bg-[var(--color-surface-container-lowest)] py-16">
      <div className="max-w-3xl mx-auto px-6 space-y-6 text-[var(--color-on-surface-variant)] leading-relaxed">
        {children}
      </div>
    </section>
  );
}
