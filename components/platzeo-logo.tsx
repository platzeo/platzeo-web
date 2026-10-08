/** The platzeo word mark. The caller sets the size, and the colour treatment where it needs one. */
export function PlatzeoLogo({ className }: { className?: string }) {
  // An SVG file: next/image would pass it through unchanged.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/logos/platzeo-header.svg" alt="platzeo" className={className} />;
}
