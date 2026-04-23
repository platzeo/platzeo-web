import Link from "next/link";
import { Sparkles, ArrowRight } from "lucide-react";

export function FoundingPartnerBanner() {
  return (
    <div className="bg-[var(--color-primary)] text-white">
      <Link
        href="/signup"
        className="group block max-w-6xl mx-auto px-6 py-2.5 flex items-center justify-center gap-2 text-center text-xs md:text-sm hover:opacity-90 transition-opacity"
      >
        <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />
        <span>
          <span className="font-semibold">Jetzt Gründungspartner werden:</span>{" "}
          <span className="text-white/90">
            Wer platzeo.de in der Beta nutzt, erhält lebenslang einen
            reduzierten Preis – garantiert, auch nach dem offiziellen Launch.
          </span>
        </span>
        <ArrowRight className="w-3.5 h-3.5 flex-shrink-0 transition-transform group-hover:translate-x-0.5" />
      </Link>
    </div>
  );
}
