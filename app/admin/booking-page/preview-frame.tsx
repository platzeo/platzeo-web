"use client";

import { useEffect, useRef, useState } from "react";

/** Width a preview mode lays the booking page out at. */
export const PREVIEW_WIDTHS = {
  // Wide enough for every desktop layout of the page (side-by-side hero,
  // large title), which start at 48rem, and narrow enough that the scaled
  // page stays legible in the preview column.
  desktop: 1024,
  mobile: 390,
} as const;

export type PreviewWidth = keyof typeof PREVIEW_WIDTHS;

/**
 * Shows its children laid out at the real width of the chosen device and
 * scaled down to the space that is there.
 *
 * The booking page lays itself out by the width of its container. The preview
 * column is about 450 px wide, so "Desktop" used to show the phone layout:
 * stacked hero, small title. Here the page gets 1024 px to lay out in and is
 * then shrunk as a whole, so the owner sees what a desktop visitor sees.
 */
export function PreviewFrame({
  width,
  children,
}: {
  width: PreviewWidth;
  children: React.ReactNode;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [innerHeight, setInnerHeight] = useState<number | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      setAvailable(outer.clientWidth);
      setInnerHeight(inner.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const layoutWidth = PREVIEW_WIDTHS[width];
  // Never enlarged: a phone preview in a wide column stays phone-sized.
  const scale = available ? Math.min(1, available / layoutWidth) : 1;
  const shownWidth = Math.round(layoutWidth * scale);

  return (
    <div ref={outerRef} className="w-full">
      <div
        className="mx-auto overflow-hidden rounded-xl border border-[var(--color-surface-container)]"
        style={{
          width: available ? shownWidth : "100%",
          height: innerHeight !== null ? Math.ceil(innerHeight * scale) : undefined,
        }}
        data-preview-width={width}
        data-preview-scale={scale.toFixed(3)}
      >
        <div
          ref={innerRef}
          style={{
            width: layoutWidth,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
