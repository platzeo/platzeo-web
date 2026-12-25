import Link from "next/link";
import { FOCUS, InlinePanel } from "@/components/admin/access/ui";
import { cn } from "@/lib/utils";

/** The help articles, one per system (lib/db/seed-docs.ts). */
const SYSTEMS = [
  ["wix", "Wix"],
  ["squarespace", "Squarespace"],
  ["jimdo", "Jimdo"],
  ["webflow", "Webflow"],
  ["shopify", "Shopify"],
  ["ionos", "IONOS"],
  ["joomla", "Joomla"],
  ["typo3", "TYPO3"],
] as const;

export function WebsitesPanel() {
  return (
    <InlinePanel title="Womit ist Ihre Website gemacht?" className="mt-3">
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
        {SYSTEMS.map(([slug, name]) => (
          <li key={slug}>
            <Link
              href={`/dokumentation/website-${slug}`}
              target="_blank"
              className={cn("inline-flex min-h-9 items-center rounded-[4px] text-sm font-medium text-[var(--color-primary)] hover:underline pointer-coarse:min-h-11 pointer-coarse:text-base", FOCUS)}
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </InlinePanel>
  );
}
