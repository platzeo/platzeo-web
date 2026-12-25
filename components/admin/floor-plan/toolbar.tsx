"use client";

import {
  FlipHorizontal,
  MousePointer2,
  Hand,
  Minus,
  BrickWall,
  DoorOpen,
  Square,
  Type,
  Eraser,
  Magnet,
  Grid3x3,
  Armchair,
  ZoomIn,
  ZoomOut,
  Maximize,
  Undo2,
  Redo2,
  RotateCw,
  Trash2,
  Pencil,
  Copy,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Tool } from "./types";
import type { TableSize } from "@/lib/types";
import { SIZE_LABELS } from "./table-dims";
import { zoomToDisplayPercent } from "./types";

const TOOL_BUTTONS: { tool: Tool; label: string; shortcut: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { tool: "select", label: "Auswahl", shortcut: "V", icon: MousePointer2 },
  { tool: "pan", label: "Verschieben", shortcut: "H", icon: Hand },
  // Wall and divider had the same icon and only a hover title (AOF-07).
  { tool: "wall", label: "Wand", shortcut: "W", icon: BrickWall },
  { tool: "divider", label: "Trennlinie", shortcut: "D", icon: Minus },
  // "O" as in opening: R turns the selection (see the selection bar).
  { tool: "door", label: "Tür", shortcut: "O", icon: DoorOpen },
  { tool: "area", label: "Bereich", shortcut: "A", icon: Square },
  { tool: "label", label: "Beschriftung", shortcut: "T", icon: Type },
  { tool: "eraser", label: "Radiergummi", shortcut: "E", icon: Eraser },
];

export function ToolRail({
  tool,
  onToolChange,
  disabled,
}: {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-row sm:flex-col gap-0.5 rounded-md bg-[var(--color-surface-container)] p-0.5 self-start max-w-full overflow-x-auto">
      {TOOL_BUTTONS.map(({ tool: t, label, shortcut, icon: Icon }) => {
        const active = tool === t;
        return (
          <button
            key={t}
            onClick={() => onToolChange(t)}
            disabled={disabled && t !== "select" && t !== "pan"}
            title={`${label} (${shortcut})`}
            aria-label={label}
            aria-pressed={active}
            className={cn(
              "w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 flex-shrink-0 rounded flex items-center justify-center transition-colors",
              active
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
              "disabled:opacity-30 disabled:cursor-not-allowed",
            )}
          >
            <Icon className="w-4 h-4 pointer-coarse:w-5 pointer-coarse:h-5" />
          </button>
        );
      })}
    </div>
  );
}

// Buttons of the view bar and the selection bar: 28 px for a mouse, 44 px
// for a finger.
const BAR_BUTTON = "h-7 pointer-coarse:h-11 pointer-coarse:min-w-11 flex items-center justify-center";

export function ViewBar({
  snapEnabled,
  gridVisible,
  showSeats,
  zoom,
  canUndo,
  canRedo,
  onToggleSnap,
  onToggleGrid,
  onToggleSeats,
  onZoomIn,
  onZoomOut,
  onResetView,
  onFitToContent,
  onUndo,
  onRedo,
  readOnly,
  live,
}: {
  snapEnabled: boolean;
  gridVisible: boolean;
  showSeats: boolean;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  onToggleSnap: () => void;
  onToggleGrid: () => void;
  onToggleSeats: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onFitToContent: () => void;
  onUndo: () => void;
  onRedo: () => void;
  readOnly?: boolean;
  /** The live plan: on a phone only the zoom is left, in the corner of the plan. */
  live?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-1.5 flex-wrap", live && "max-sm:absolute max-sm:right-0 max-sm:top-2 max-sm:z-20")}>
      {!readOnly && (
        <Toggle active={snapEnabled} onClick={onToggleSnap} icon={<Magnet className="w-3.5 h-3.5" />} label="Raster fängt" />
      )}
      <Toggle active={gridVisible} onClick={onToggleGrid} icon={<Grid3x3 className="w-3.5 h-3.5" />} label="Raster zeigen" className="max-sm:hidden" />
      <Toggle active={showSeats} onClick={onToggleSeats} icon={<Armchair className="w-3.5 h-3.5" />} label="Stühle" className={live ? "max-sm:hidden" : undefined} />

      <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
        <button onClick={onZoomOut} title="Herauszoomen" aria-label="Herauszoomen" className={cn(BAR_BUTTON, "px-2 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]")}>
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button onClick={onResetView} title="100% Ansicht" className={cn(BAR_BUTTON, "max-sm:hidden px-2 text-xs text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] border-x border-[var(--color-outline-variant)]/20 min-w-[3.4rem] tabular-nums")}>
          {zoomToDisplayPercent(zoom)}%
        </button>
        <button onClick={onZoomIn} title="Hineinzoomen" aria-label="Hineinzoomen" className={cn(BAR_BUTTON, "px-2 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]")}>
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
      <button onClick={onFitToContent} title="An Inhalt anpassen" aria-label="An Inhalt anpassen" className={cn(BAR_BUTTON, "gap-1 px-2 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]")}>
        <Maximize className="w-3.5 h-3.5" />
      </button>

      {!readOnly && (
        <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
          <button onClick={onUndo} disabled={!canUndo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig" className={cn(BAR_BUTTON, "px-2 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30")}>
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={onRedo} disabled={!canRedo} title="Wiederholen (Strg+Shift+Z)" aria-label="Wiederholen" className={cn(BAR_BUTTON, "px-2 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30 border-l border-[var(--color-outline-variant)]/20")}>
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function Toggle({ active, onClick, icon, label, className }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; className?: string }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        BAR_BUTTON,
        "gap-1.5 px-2.5 rounded-md text-xs",
        active
          ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
          : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
        className,
      )}
    >
      {icon}
    </button>
  );
}

// Selection contextual bar — appears only when something is selected.
export function SelectionBar({
  kind,
  size,
  onRotate,
  onCycleSize,
  onDuplicate,
  onEdit,
  onDelete,
  onUnplace,
  onFlip,
  onMore,
  label,
}: {
  kind: "table" | "resource" | "element" | "vertex";
  size?: TableSize;
  /** What is selected, when "Element" is not enough ("Tür", "Wand"). */
  label?: string;
  onRotate?: () => void;
  onFlip?: () => void;
  /** Opens the context menu of the selection (what a right click shows). */
  onMore?: (anchor: HTMLElement) => void;
  onCycleSize?: () => void;
  onDuplicate?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onUnplace?: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {onRotate && (
        <SelButton onClick={onRotate} title="Drehen (R)">
          <RotateCw className="w-3.5 h-3.5" /> Drehen
        </SelButton>
      )}
      {onFlip && (
        <SelButton onClick={onFlip} title="Spiegeln">
          <FlipHorizontal className="w-3.5 h-3.5" /> Spiegeln
        </SelButton>
      )}
      {/* With a finger the bar keeps to what is used most; size and
          "remove from plan" are in "Mehr" there. */}
      {onCycleSize && (
        <SelButton onClick={onCycleSize} title="Größe S→M→L" className={onMore ? "pointer-coarse:hidden" : undefined}>
          {size ? SIZE_LABELS[size] : "M"} →
        </SelButton>
      )}
      {onDuplicate && (
        <SelButton onClick={onDuplicate} title="Duplizieren (Strg+D)">
          <Copy className="w-3.5 h-3.5" />
        </SelButton>
      )}
      {onEdit && (
        <SelButton onClick={onEdit} title="Bearbeiten">
          <Pencil className="w-3.5 h-3.5" /> Bearbeiten
        </SelButton>
      )}
      {onUnplace && (
        <SelButton onClick={onUnplace} title="Vom Plan entfernen" className={onMore ? "pointer-coarse:hidden" : undefined}>
          Vom Plan entfernen
        </SelButton>
      )}
      {onDelete && (
        <SelButton onClick={onDelete} title="Löschen (Entf)" danger>
          <Trash2 className="w-3.5 h-3.5" /> Löschen
        </SelButton>
      )}
      {onMore && (
        <button
          type="button"
          onClick={(e) => onMore(e.currentTarget)}
          title="Weitere Aktionen"
          className={cn(
            BAR_BUTTON,
            "gap-1 px-2.5 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]",
          )}
        >
          Mehr
        </button>
      )}
      <span className="text-[11px] text-[var(--color-on-surface-variant)] ml-1">
        {label ?? (kind === "table" ? "Tisch" : kind === "resource" ? "Aktivität" : kind === "vertex" ? "Eckpunkt" : "Element")}
      </span>
    </div>
  );
}

function SelButton({
  onClick,
  title,
  danger,
  className,
  children,
}: {
  onClick: () => void;
  title?: string;
  danger?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        BAR_BUTTON,
        className,
        "gap-1 px-2.5 rounded-md text-xs",
        danger
          ? "text-[var(--color-error)] bg-[var(--color-surface-container)] hover:bg-[var(--color-error-container)]"
          : "text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]",
      )}
    >
      {children}
    </button>
  );
}
