"use client";

import {
  MousePointer2,
  Hand,
  Minus,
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
  { tool: "wall", label: "Wand", shortcut: "W", icon: Minus },
  { tool: "divider", label: "Trennlinie", shortcut: "D", icon: Minus },
  { tool: "door", label: "Tür", shortcut: "R", icon: DoorOpen },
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
    <div className="flex flex-col gap-0.5 rounded-md bg-[var(--color-surface-container)] p-0.5 self-start">
      {TOOL_BUTTONS.map(({ tool: t, label, shortcut, icon: Icon }) => {
        const active = tool === t;
        return (
          <button
            key={t}
            onClick={() => onToolChange(t)}
            disabled={disabled && t !== "select" && t !== "pan"}
            title={`${label} (${shortcut})`}
            className={cn(
              "w-8 h-8 rounded flex items-center justify-center transition-colors",
              active
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
              "disabled:opacity-30 disabled:cursor-not-allowed",
            )}
          >
            <Icon className="w-4 h-4" />
          </button>
        );
      })}
    </div>
  );
}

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
}) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {!readOnly && (
        <Toggle active={snapEnabled} onClick={onToggleSnap} icon={<Magnet className="w-3.5 h-3.5" />} label="Raster fängt" />
      )}
      <Toggle active={gridVisible} onClick={onToggleGrid} icon={<Grid3x3 className="w-3.5 h-3.5" />} label="Raster zeigen" />
      <Toggle active={showSeats} onClick={onToggleSeats} icon={<Armchair className="w-3.5 h-3.5" />} label="Stühle" />

      <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
        <button onClick={onZoomOut} title="Herauszoomen" className="px-2 h-7 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]">
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button onClick={onResetView} title="100% Ansicht" className="px-2 h-7 text-xs text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] border-x border-[var(--color-outline-variant)]/20 min-w-[3.4rem] tabular-nums">
          {zoomToDisplayPercent(zoom)}%
        </button>
        <button onClick={onZoomIn} title="Hineinzoomen" className="px-2 h-7 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]">
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
      <button onClick={onFitToContent} title="An Inhalt anpassen" className="flex items-center gap-1 px-2 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]">
        <Maximize className="w-3.5 h-3.5" />
      </button>

      {!readOnly && (
        <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
          <button onClick={onUndo} disabled={!canUndo} title="Rückgängig (Strg+Z)" className="px-2 h-7 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30">
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={onRedo} disabled={!canRedo} title="Wiederholen (Strg+Shift+Z)" className="px-2 h-7 text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30 border-l border-[var(--color-outline-variant)]/20">
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function Toggle({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      title={label}
      className={cn(
        "flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs",
        active
          ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
          : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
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
}: {
  kind: "table" | "resource" | "element" | "vertex";
  size?: TableSize;
  onRotate?: () => void;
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
      {onCycleSize && (
        <SelButton onClick={onCycleSize} title="Größe S→M→L">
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
        <SelButton onClick={onUnplace} title="Vom Plan entfernen">
          Vom Plan entfernen
        </SelButton>
      )}
      {onDelete && (
        <SelButton onClick={onDelete} title="Löschen (Entf)" danger>
          <Trash2 className="w-3.5 h-3.5" /> Löschen
        </SelButton>
      )}
      <span className="text-[10px] uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]/60 ml-1">
        {kind === "table" ? "Tisch" : kind === "resource" ? "Aktivität" : kind === "vertex" ? "Eckpunkt" : "Element"}
      </span>
    </div>
  );
}

function SelButton({
  onClick,
  title,
  danger,
  children,
}: {
  onClick: () => void;
  title?: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        "flex items-center gap-1 px-2.5 h-7 rounded-md text-xs",
        danger
          ? "text-[var(--color-error)] bg-[var(--color-surface-container)] hover:bg-[var(--color-error-container)]"
          : "text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]",
      )}
    >
      {children}
    </button>
  );
}
