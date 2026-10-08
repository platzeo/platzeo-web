"use client";

import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

/**
 * A list of rows that reads as a table when its container is wide enough.
 * When it is not, the first cell becomes a line of its own and the others
 * follow as running "label: value" text. The switch follows the
 * width of the list itself (container query), not of the window, so it also
 * holds next to the sidebar.
 *
 * `columns` is the grid template of the wide layout. `wide` says from which
 * container width the table layout applies: "md" from 42rem, "xl" from 64rem.
 */
type Wide = "md" | "xl";

const LAYOUT: Record<Wide, { head: string; row: string; label: string }> = {
  md: {
    head: "hidden @2xl:grid @2xl:[grid-template-columns:var(--cols)]",
    row: "@2xl:grid @2xl:[grid-template-columns:var(--cols)]",
    label: "@2xl:hidden",
  },
  xl: {
    head: "hidden @5xl:grid @5xl:[grid-template-columns:var(--cols)]",
    row: "@5xl:grid @5xl:[grid-template-columns:var(--cols)]",
    label: "@5xl:hidden",
  },
};

const WideContext = createContext<Wide>("md");

export function Rows({
  columns,
  head,
  children,
  label,
  wide = "md",
}: {
  columns: string;
  head: string[];
  children: React.ReactNode;
  /** Accessible name of the table. */
  label: string;
  wide?: Wide;
}) {
  return (
    <WideContext.Provider value={wide}>
      <div
        role="table"
        aria-label={label}
        className="@container -mx-2 text-sm"
        style={{ ["--cols" as string]: columns }}
      >
        <div
          role="row"
          className={cn("gap-x-4 px-2 pb-1.5 text-xs text-[var(--color-on-surface-variant)]", LAYOUT[wide].head)}
        >
          {head.map((h, i) => (
            <span key={`${h}-${i}`} role="columnheader">
              {h}
            </span>
          ))}
        </div>
        <div role="rowgroup">{children}</div>
      </div>
    </WideContext.Provider>
  );
}

/** One row; rows are told apart by a light stripe, not by lines. */
export function Row({
  children,
  className,
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const wide = useContext(WideContext);
  return (
    <div
      role="row"
      id={id}
      className={cn(
        "flex flex-wrap gap-x-4 gap-y-0.5 rounded-md px-2 py-2 odd:bg-[var(--color-surface-container-low)]",
        LAYOUT[wide].row,
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A cell; `label` stands in front of the value while the rows are stacked. */
export function Cell({
  label,
  children,
  className,
}: {
  label?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const wide = useContext(WideContext);
  return (
    <div role="cell" className={cn("min-w-0 first:w-full text-[var(--color-on-surface)]", className)}>
      {label && (
        <span className={cn("text-[var(--color-on-surface-variant)]", LAYOUT[wide].label)}>{label}: </span>
      )}
      {children}
    </div>
  );
}
