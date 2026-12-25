"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** What few people need, behind one line. `force` opens it, for an error inside. */
export function More({
  label = "Mehr",
  force = false,
  className,
  children,
}: {
  label?: string;
  force?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(force);
  const id = useId();
  // Stays open once the error is gone: the person is still typing in there.
  if (force && !open) setOpen(true);
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="inline-flex min-h-10 pointer-coarse:min-h-11 items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:underline cursor-pointer"
      >
        {label}
        <ChevronDown className={cn("h-4 w-4", open && "rotate-180")} aria-hidden />
      </button>
      {open && <div id={id}>{children}</div>}
    </div>
  );
}
