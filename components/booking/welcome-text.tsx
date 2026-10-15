"use client";

import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

// Literal class names, so Tailwind finds them.
const CLAMP = { 1: "line-clamp-1", 3: "line-clamp-3" } as const;

/**
 * The welcome text of the booking page's hero (G-32). A long text is cut
 * after a few lines and a real button ("mehr" / "more") shows the rest; a
 * text that fits shows whole with no button. Whether it fits is measured in
 * the browser, so it follows the width of the page and of the admin preview.
 *
 * The whole text is in the document either way, so a screen reader reads it
 * all; the button says with aria-expanded whether the rest is shown.
 * Without scripts the text is not cut (see the noscript rule).
 */
export function WelcomeText({
  text,
  lines,
  layout = "block",
  className = "",
  wrapperClassName = "",
  style,
  moreLabel,
  lessLabel,
}: {
  text: string;
  /** How many lines show before the cut. */
  lines: keyof typeof CLAMP;
  /** "block": the button under the text. "inline": beside it, for the one-row compact hero. */
  layout?: "block" | "inline";
  /** Classes of the paragraph (size, spacing). */
  className?: string;
  /** Classes of the element around paragraph and button (width, margin, alignment). */
  wrapperClassName?: string;
  /** Colour of the paragraph. */
  style?: CSSProperties;
  moreLabel: string;
  lessLabel: string;
}) {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, expanded, lines]);

  const button = (clamped || expanded) && (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={id}
      onClick={() => setExpanded((v) => !v)}
      className={`shrink-0 inline-flex items-center justify-center px-1.5 min-h-7 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${layout === "inline" ? "text-xs" : "text-sm"} pointer-coarse:text-base font-semibold underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--hero-text)]${
        layout === "inline" ? " pointer-coarse:-my-3.5" : ""
      }`}
      style={{ color: "var(--hero-text)" }}
    >
      {expanded ? lessLabel : moreLabel}
    </button>
  );

  return (
    <div className={`${layout === "inline" ? "flex items-baseline gap-1" : ""} ${wrapperClassName}`.trim()}>
      <noscript>
        <style>{`[data-welcome-text]{display:block;-webkit-line-clamp:unset;overflow:visible}`}</style>
      </noscript>
      <p
        id={id}
        ref={ref}
        data-welcome-text=""
        className={`${className} ${layout === "inline" ? "min-w-0 flex-1" : ""} ${expanded ? "" : CLAMP[lines]}`.trim()}
        style={style}
      >
        {text}
      </p>
      {button}
    </div>
  );
}
