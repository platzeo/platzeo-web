"use client";

import { usePathname } from "next/navigation";

export function BetaBanner() {
  const pathname = usePathname();
  if (pathname?.startsWith("/admin") || pathname?.startsWith("/my")) {
    return null;
  }
  return (
    <div className="gradient-primary text-white text-center text-xs sm:text-sm px-4 py-2 font-medium">
      <span className="opacity-95">
        platzeo.de ist gerade in der Beta – werden Sie Gründungspartner und nutzen Sie die komplette Plattform dauerhaft kostenlos.
      </span>
    </div>
  );
}
