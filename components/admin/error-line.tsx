"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Why an action in a drawer or panel failed. The line brings itself into
 * view when it appears or changes: the button that caused it may sit a
 * screen further down, and an error nobody sees reads as "nothing happened".
 */
export function ErrorLine({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (children) ref.current?.scrollIntoView({ block: "nearest" });
  }, [children]);
  if (!children) return null;
  return (
    <p
      ref={ref}
      role="alert"
      className={cn(
        "text-sm text-[var(--color-error)] bg-[var(--color-error-container)] rounded-md px-3 py-2 scroll-my-4",
        className,
      )}
    >
      {children}
    </p>
  );
}

/**
 * After a failed check of a form: puts the first field marked as invalid
 * where the user can see it. On a phone the submit button stays on screen
 * while the field with the message is far above it.
 */
export function revealFirstInvalid(root: HTMLElement | null) {
  // After the render that marks the fields.
  requestAnimationFrame(() => {
    const field = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!field) return;
    field.scrollIntoView({ block: "center" });
    field.focus({ preventScroll: true });
  });
}
