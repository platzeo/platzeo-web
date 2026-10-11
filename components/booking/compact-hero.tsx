import { MapPin, UtensilsCrossed } from "lucide-react";

/**
 * The small hero of the guest pages reached from a mail (/manage, /verify):
 * the look of the `gradient` hero, one line for the name, one for what the
 * page is (L-12). It replaces two copies of the same markup in those pages.
 * Without hooks, so the server pages render it.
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
      {heroImageUrl ? (
        <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${heroImageUrl})` }}>
          <div className="absolute inset-0 bg-black/60" />
        </div>
      ) : (
        <div
          className="absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 50%, white 1px, transparent 1px), radial-gradient(circle at 80% 20%, white 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />
      )}
      <div className="relative max-w-xl mx-auto px-6 py-8 text-center">
        <div className="flex items-center justify-center gap-3 mb-2">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center overflow-hidden flex-shrink-0"
            style={{ backgroundColor: "var(--hero-glass-bg)" }}
          >
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={logoAlt} className="w-full h-full object-cover" />
            ) : (
              <UtensilsCrossed className="w-5 h-5" style={{ color: "var(--hero-text)" }} />
            )}
          </div>
          <h1 className="font-display text-2xl font-bold leading-tight" style={{ color: "var(--hero-text)" }}>
            {title}
          </h1>
        </div>
        <p className="text-sm" style={{ color: "var(--hero-text-muted)" }}>
          {label}
        </p>
        {address && (
          <div className="flex justify-center items-center gap-1.5 text-xs mt-2" style={{ color: "var(--hero-text-faint)" }}>
            <MapPin className="w-3 h-3 flex-shrink-0" />
            <span className="truncate">{address}</span>
          </div>
        )}
      </div>
    </div>
  );
}
