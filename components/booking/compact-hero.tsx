/** The restaurant's logo as it was uploaded: whole, in its own proportions, without a frame. */
export function HeroLogo({ logoUrl, alt, className }: { logoUrl: string | null; alt: string; className: string }) {
  if (!logoUrl) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={logoUrl} alt={alt} className={`${className} w-auto max-w-40 object-contain flex-shrink-0`} />;
}

/** The hero photo, darkened by 60 % (HERO_IMAGE_OVERLAY): white text keeps 4.5:1 on a white photo. */
export function HeroPhoto({ heroImageUrl }: { heroImageUrl: string | null }) {
  if (!heroImageUrl) return null;
  return (
    <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${heroImageUrl})` }}>
      <div className="absolute inset-0 bg-black/60" />
    </div>
  );
}

/**
 * The header of the guest pages reached from a mail (/manage, /pay, /verify):
 * the restaurant's colour or photo, its name and what the page is. Without
 * hooks, so the server pages render it.
 */
export function CompactHero({
  title,
  label,
  address,
  logoUrl,
  logoAlt,
  heroImageUrl,
}: {
  title: string;
  label: string;
  address: string | null;
  logoUrl: string | null;
  logoAlt: string;
  heroImageUrl: string | null;
}) {
  return (
    <div className="gradient-primary relative overflow-hidden">
      <HeroPhoto heroImageUrl={heroImageUrl} />
      <div className="relative max-w-xl mx-auto px-4 sm:px-6 py-8 text-center">
        <div className="flex items-center justify-center gap-3 mb-2">
          <HeroLogo logoUrl={logoUrl} alt={logoAlt} className="h-9" />
          <h1 className="font-display text-2xl font-bold leading-tight" style={{ color: "var(--hero-text)" }}>
            {title}
          </h1>
        </div>
        <p className="text-sm" style={{ color: "var(--hero-text-muted)" }}>
          {label}
        </p>
        {address && (
          <p className="truncate text-xs mt-2" style={{ color: "var(--hero-text-faint)" }}>
            {address}
          </p>
        )}
      </div>
    </div>
  );
}
