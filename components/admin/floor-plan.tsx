"use client";

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import {
  Plus,
  RotateCw,
  Armchair,
  Magnet,
  Minus,
  Trash2,
  MousePointer2,
  ZoomIn,
  ZoomOut,
  Maximize,
} from "lucide-react";
import { useAdminStore } from "@/lib/store";
import type { Table, TableStatus, TableSize, FloorPlanElement } from "@/lib/types";
import { cn } from "@/lib/utils";

// ── Snap grid ────────────────────────────────────────────────────────

const GRID_STEP = 2;

function snapToGrid(value: number, enabled: boolean): number {
  if (!enabled) return value;
  return Math.round(value / GRID_STEP) * GRID_STEP;
}

// ── Zoom constants ───────────────────────────────────────────────────

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15;

// ── Status colours ───────────────────────────────────────────────────

const STATUS_COLORS: Record<
  TableStatus,
  { bg: string; border: string; dot: string }
> = {
  free: {
    bg: "bg-[var(--color-surface-container-lowest)]",
    border: "border-[var(--color-outline-variant)]",
    dot: "bg-[var(--color-status-confirmed)]",
  },
  reserved: {
    bg: "bg-[var(--color-surface-container-low)]",
    border: "border-[var(--color-status-pending)]",
    dot: "bg-[var(--color-status-pending)]",
  },
  occupied: {
    bg: "bg-[var(--color-surface-container)]",
    border: "border-[var(--color-status-seated)]",
    dot: "bg-[var(--color-status-seated)]",
  },
  maintenance: {
    bg: "bg-[var(--color-error-container)]",
    border: "border-[var(--color-error)]",
    dot: "bg-[var(--color-error)]",
  },
};

const STATUS_LABELS: Record<TableStatus, string> = {
  free: "Frei",
  reserved: "Reserviert",
  occupied: "Besetzt",
  maintenance: "Gesperrt",
};

// ── Table dimensions by shape × size (w%, h% of canvas) ─────────────

const SIZE_LABELS: Record<TableSize, string> = {
  sm: "S",
  md: "M",
  lg: "L",
};

const TABLE_DIMS: Record<
  Table["shape"],
  Record<TableSize, { w: number; h: number }>
> = {
  rect: {
    sm: { w: 7, h: 5 },
    md: { w: 10, h: 7 },
    lg: { w: 14, h: 9 },
  },
  round: {
    sm: { w: 5, h: 5 },
    md: { w: 7, h: 7 },
    lg: { w: 10, h: 10 },
  },
};

function getTableDims(table: Table) {
  // Custom dimensions override size presets
  if (table.floorWidth != null && table.floorHeight != null) {
    return { w: table.floorWidth, h: table.floorHeight };
  }
  return TABLE_DIMS[table.shape][table.size ?? "md"];
}

// ── Seat positions around a table ────────────────────────────────────

function getSeatPositions(
  table: Table,
  wPx: number,
  hPx: number,
): { x: number; y: number }[] {
  const isRound = table.shape === "round";
  const pad = 6;

  if (isRound) {
    const seats = table.seatLayout
      ? table.seatLayout.top + table.seatLayout.bottom + table.seatLayout.left + table.seatLayout.right
      : table.maxCapacity;
    if (seats <= 0) return [];
    const positions: { x: number; y: number }[] = [];
    const radius = wPx / 2 + pad + 4;
    for (let i = 0; i < seats; i++) {
      const angle = (2 * Math.PI * i) / seats - Math.PI / 2;
      positions.push({
        x: wPx / 2 + Math.cos(angle) * radius,
        y: hPx / 2 + Math.sin(angle) * radius,
      });
    }
    return positions;
  }

  // Rectangular: use seatLayout if set, else auto-distribute from maxCapacity
  const positions: { x: number; y: number }[] = [];
  let topCount: number, bottomCount: number, leftCount: number, rightCount: number;

  if (table.seatLayout) {
    topCount = table.seatLayout.top;
    bottomCount = table.seatLayout.bottom;
    leftCount = table.seatLayout.left;
    rightCount = table.seatLayout.right;
  } else {
    const seats = table.maxCapacity;
    if (seats <= 0) return [];
    const perimeter = 2 * (wPx + hPx);
    const tb = Math.max(1, Math.round((seats * wPx) / perimeter));
    const lr = Math.max(0, Math.ceil((seats - tb * 2) / 2));
    let placed = 0;
    topCount = Math.min(tb, seats - placed); placed += topCount;
    bottomCount = Math.min(tb, seats - placed); placed += bottomCount;
    leftCount = Math.min(lr, seats - placed); placed += leftCount;
    rightCount = seats - placed;
  }

  for (let i = 0; i < topCount; i++) {
    positions.push({ x: (wPx / (topCount + 1)) * (i + 1), y: -pad });
  }
  for (let i = 0; i < bottomCount; i++) {
    positions.push({ x: (wPx / (bottomCount + 1)) * (i + 1), y: hPx + pad });
  }
  for (let i = 0; i < leftCount; i++) {
    positions.push({ x: -pad, y: (hPx / (leftCount + 1)) * (i + 1) });
  }
  for (let i = 0; i < rightCount; i++) {
    positions.push({ x: wPx + pad, y: (hPx / (rightCount + 1)) * (i + 1) });
  }
  return positions;
}

// ── Combination line renderer ────────────────────────────────────────

function CombinationLines({
  tables,
  canvasW,
  canvasH,
}: {
  tables: Table[];
  canvasW: number;
  canvasH: number;
}) {
  const drawn = new Set<string>();
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];

  for (const t of tables) {
    if (t.posX == null || t.posY == null) continue;
    const { w: tw, h: th } = getTableDims(t);
    const cx1 = ((t.posX + tw / 2) / 100) * canvasW;
    const cy1 = ((t.posY + th / 2) / 100) * canvasH;

    for (const otherId of t.combinableWith) {
      const pairKey = [t.id, otherId].sort().join(":");
      if (drawn.has(pairKey)) continue;
      const other = tables.find((o) => o.id === otherId);
      if (!other || other.posX == null || other.posY == null) continue;
      const { w: ow, h: oh } = getTableDims(other);
      const cx2 = ((other.posX + ow / 2) / 100) * canvasW;
      const cy2 = ((other.posY + oh / 2) / 100) * canvasH;
      lines.push({ x1: cx1, y1: cy1, x2: cx2, y2: cy2 });
      drawn.add(pairKey);
    }
  }

  if (lines.length === 0) return null;
  return (
    <svg
      className="absolute inset-0 pointer-events-none"
      width={canvasW}
      height={canvasH}
      style={{ zIndex: 1 }}
    >
      {lines.map((l, i) => (
        <g key={i}>
          <line
            x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
            stroke="var(--color-primary)" strokeWidth={1.5}
            strokeDasharray="5 4" strokeOpacity={0.5}
          />
          <circle
            cx={(l.x1 + l.x2) / 2} cy={(l.y1 + l.y2) / 2} r={4}
            fill="var(--color-primary)" fillOpacity={0.25}
            stroke="var(--color-primary)" strokeWidth={1}
          />
        </g>
      ))}
    </svg>
  );
}

// ── Wall renderer ────────────────────────────────────────────────────

function WallLines({
  elements,
  canvasW,
  canvasH,
  onSelectElement,
  selectedElementId,
  interactive,
}: {
  elements: FloorPlanElement[];
  canvasW: number;
  canvasH: number;
  onSelectElement?: (id: string) => void;
  selectedElementId?: string | null;
  interactive: boolean;
}) {
  if (elements.length === 0) return null;
  return (
    <svg
      className="absolute inset-0"
      width={canvasW}
      height={canvasH}
      style={{ zIndex: 1, pointerEvents: interactive ? "auto" : "none" }}
    >
      {elements.map((el) => {
        const x1 = (el.x1 / 100) * canvasW;
        const y1 = (el.y1 / 100) * canvasH;
        const x2 = (el.x2 / 100) * canvasW;
        const y2 = (el.y2 / 100) * canvasH;
        const isWall = el.type === "wall";
        const isDivider = el.type === "divider";
        const isLabel = el.type === "label";
        const isSelected = el.id === selectedElementId;

        return (
          <g key={el.id}>
            {interactive && onSelectElement && (
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="transparent" strokeWidth={12}
                style={{ cursor: "pointer" }}
                onClick={(e) => { e.stopPropagation(); onSelectElement(el.id); }}
              />
            )}
            {isSelected && (
              <line
                x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="var(--color-primary)"
                strokeWidth={(isWall ? 4 : 2) + 6}
                strokeLinecap="round"
                strokeOpacity={0.3}
                style={{ pointerEvents: "none" }}
              />
            )}
            <line
              x1={x1} y1={y1} x2={x2} y2={y2}
              stroke={isSelected ? "var(--color-primary)" : isWall ? "var(--color-on-surface)" : isDivider ? "var(--color-outline-variant)" : "transparent"}
              strokeWidth={isWall ? 4 : 2}
              strokeDasharray={isDivider ? "6 4" : undefined}
              strokeOpacity={isSelected ? 1 : isWall ? 0.7 : 0.5}
              strokeLinecap="round"
              style={{ pointerEvents: "none" }}
            />
            {isLabel && el.label && (
              <text
                x={(x1 + x2) / 2} y={(y1 + y2) / 2}
                textAnchor="middle" dominantBaseline="middle"
                fill="var(--color-on-surface-variant)"
                fontSize={11} fontWeight={600}
                style={{ pointerEvents: "none" }}
              >
                {el.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ── Table token ──────────────────────────────────────────────────────

function TableToken({
  table,
  isSelected,
  wPx,
  hPx,
  textRefPx,
  showSeats,
}: {
  table: Table;
  isSelected: boolean;
  wPx: number;
  hPx: number;
  textRefPx: number;
  showSeats: boolean;
}) {
  const colors = STATUS_COLORS[table.status];
  const isRound = table.shape === "round";
  const fontSize = Math.max(9, textRefPx * 0.11);
  const subSize = Math.max(8, textRefPx * 0.09);
  const dotSize = Math.max(4, textRefPx * 0.07);

  const seats = useMemo(
    () => (showSeats ? getSeatPositions(table, wPx, hPx) : []),
    [showSeats, table.maxCapacity, table.shape, wPx, hPx],
  );

  return (
    <div className="relative" style={{ width: wPx, height: hPx }}>
      {seats.map((s, i) => (
        <span
          key={i}
          className="absolute rounded-full bg-[var(--color-outline-variant)]"
          style={{ width: 8, height: 8, left: s.x - 4, top: s.y - 4, opacity: 0.5 }}
        />
      ))}
      <div
        className={cn(
          "w-full h-full border-2 flex flex-col items-center justify-center relative select-none",
          colors.bg,
          isSelected ? "border-[var(--color-primary)]" : colors.border,
          isRound ? "rounded-full" : "rounded-md",
        )}
        style={{
          boxShadow: isSelected
            ? "0 0 0 2px var(--color-primary)"
            : "var(--shadow-ambient)",
        }}
      >
        <p
          className="font-display font-semibold text-[var(--color-on-surface)] leading-none text-center px-1"
          style={{ fontSize }}
        >
          {table.name}
        </p>
        <p
          className="text-[var(--color-on-surface-variant)] text-center leading-none mt-0.5"
          style={{ fontSize: subSize }}
        >
          {table.minCapacity}–{table.maxCapacity}P
        </p>
        <span
          className={cn("absolute top-1 right-1 rounded-full", colors.dot)}
          style={{ width: dotSize, height: dotSize }}
        />
        {table.combinableWith.length > 0 && (
          <span
            className="absolute bottom-1 left-1 rounded-sm bg-[var(--color-primary)] opacity-70"
            style={{ width: dotSize, height: dotSize }}
            title="Kombinierbar"
          />
        )}
        <span
          className="absolute bottom-0.5 right-0.5 text-[var(--color-on-surface-variant)] opacity-50 font-bold"
          style={{ fontSize: Math.max(7, wPx * 0.07) }}
        >
          {SIZE_LABELS[table.size ?? "md"]}
        </span>
      </div>
    </div>
  );
}

// ── Snap grid overlay ────────────────────────────────────────────────

function SnapGrid({
  canvasW,
  canvasH,
  visible,
}: {
  canvasW: number;
  canvasH: number;
  visible: boolean;
}) {
  if (!visible) return null;
  const lines: React.ReactNode[] = [];
  for (let pct = 0; pct <= 100; pct += GRID_STEP) {
    const x = (pct / 100) * canvasW;
    lines.push(
      <line key={`v-${pct}`} x1={x} y1={0} x2={x} y2={canvasH}
        stroke="var(--color-outline-variant)" strokeWidth={0.5} strokeOpacity={0.15}
      />,
    );
  }
  for (let pct = 0; pct <= 100; pct += GRID_STEP) {
    const y = (pct / 100) * canvasH;
    lines.push(
      <line key={`h-${pct}`} x1={0} y1={y} x2={canvasW} y2={y}
        stroke="var(--color-outline-variant)" strokeWidth={0.5} strokeOpacity={0.15}
      />,
    );
  }
  return (
    <svg className="absolute inset-0 pointer-events-none" width={canvasW} height={canvasH} style={{ zIndex: 0 }}>
      {lines}
    </svg>
  );
}

// ── Tool modes ───────────────────────────────────────────────────────

type ToolMode = "select" | "wall" | "divider";

// ── Main FloorPlanView ────────────────────────────────────────────────

interface FloorPlanViewProps {
  onEditTable?: (table: Table) => void;
  onAddTable?: () => void;
  readOnly?: boolean;
}

export function FloorPlanView({ onEditTable, onAddTable, readOnly = false }: FloorPlanViewProps) {
  const {
    tables, areas,
    updateTablePosition, updateTable, updateTableStatus,
    floorPlanElements, updateFloorPlanElements,
  } = useAdminStore();

  const [selectedAreaId, setSelectedAreaId] = useState<string>("all");
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showSeats, setShowSeats] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>("select");

  // Wall drawing & selection
  const [wallStart, setWallStart] = useState<{ x: number; y: number } | null>(null);
  const [wallPreview, setWallPreview] = useState<{ x: number; y: number } | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);

  // Zoom & pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 900, h: 540 });

  // Drag state for tables
  type DragState = {
    tableId: string;
    startPointerX: number;
    startPointerY: number;
    startPosX: number;
    startPosY: number;
    pendingX?: number;
    pendingY?: number;
  };
  const dragRef = useRef<DragState | null>(null);
  const didDragRef = useRef(false);

  // Pan state
  type PanState = {
    startPointerX: number;
    startPointerY: number;
    startPanX: number;
    startPanY: number;
  };
  const panRef = useRef<PanState | null>(null);
  const didPanRef = useRef(false);

  // Measure canvas (the inner content area, unscaled)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => {
      // Canvas natural size = viewport size (before zoom)
      const vp = viewportRef.current;
      if (vp) setCanvasSize({ w: vp.clientWidth, h: vp.clientHeight });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const areaOptions = [
    { id: "all", name: "Alle" },
    ...areas.map((a) => ({ id: a.id, name: a.name })),
  ];

  const visibleTables = tables.filter(
    (t) => selectedAreaId === "all" || t.areaId === selectedAreaId,
  );
  const placedTables = visibleTables.filter(
    (t) => t.posX != null && t.posY != null,
  );
  const unplacedTables = visibleTables.filter(
    (t) => t.posX == null || t.posY == null,
  );

  // ── Screen → canvas % (accounting for zoom + pan) ─────────────────

  const screenToCanvasPct = useCallback(
    (clientX: number, clientY: number) => {
      const vp = viewportRef.current;
      if (!vp) return { x: 0, y: 0 };
      const rect = vp.getBoundingClientRect();
      // Position within viewport in px
      const vpX = clientX - rect.left;
      const vpY = clientY - rect.top;
      // Convert to canvas coordinates (undo pan + zoom)
      const canvasX = (vpX - pan.x) / zoom;
      const canvasY = (vpY - pan.y) / zoom;
      // Convert to percentage
      return {
        x: (canvasX / canvasSize.w) * 100,
        y: (canvasY / canvasSize.h) * 100,
      };
    },
    [zoom, pan, canvasSize],
  );

  // ── Zoom ──────────────────────────────────────────────────────────

  // Wheel handler - attached natively with { passive: false } so we can
  // preventDefault and stop the page from scrolling while over the canvas.
  const handleWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      const vp = viewportRef.current;
      if (!vp) return;

      const rect = vp.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      const direction = e.deltaY < 0 ? 1 : -1;
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + direction * ZOOM_STEP));
      if (newZoom === zoom) return;

      const scale = newZoom / zoom;
      const newPanX = cursorX - (cursorX - pan.x) * scale;
      const newPanY = cursorY - (cursorY - pan.y) * scale;

      setZoom(newZoom);
      setPan({ x: newPanX, y: newPanY });
    },
    [zoom, pan],
  );

  // Attach wheel listener natively with { passive: false }
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    vp.addEventListener("wheel", handleWheel, { passive: false });
    return () => vp.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  const zoomIn = useCallback(() => {
    const newZoom = Math.min(MAX_ZOOM, zoom + ZOOM_STEP);
    // Zoom toward center
    const vp = viewportRef.current;
    if (vp) {
      const cx = vp.clientWidth / 2;
      const cy = vp.clientHeight / 2;
      const scale = newZoom / zoom;
      setPan({ x: cx - (cx - pan.x) * scale, y: cy - (cy - pan.y) * scale });
    }
    setZoom(newZoom);
  }, [zoom, pan]);

  const zoomOut = useCallback(() => {
    const newZoom = Math.max(MIN_ZOOM, zoom - ZOOM_STEP);
    const vp = viewportRef.current;
    if (vp) {
      const cx = vp.clientWidth / 2;
      const cy = vp.clientHeight / 2;
      const scale = newZoom / zoom;
      setPan({ x: cx - (cx - pan.x) * scale, y: cy - (cy - pan.y) * scale });
    }
    setZoom(newZoom);
  }, [zoom, pan]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  // ── Table drag ────────────────────────────────────────────────────

  const handleTablePointerDown = useCallback(
    (e: React.PointerEvent, table: Table) => {
      if (toolMode !== "select") return;
      e.stopPropagation();
      if (!readOnly) {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        didDragRef.current = false;
        dragRef.current = {
          tableId: table.id,
          startPointerX: e.clientX,
          startPointerY: e.clientY,
          startPosX: table.posX ?? 0,
          startPosY: table.posY ?? 0,
        };
      }
      setSelectedTableId(table.id);
      setSelectedElementId(null);
    },
    [toolMode, readOnly],
  );

  // ── Viewport pointer move (handles table drag, pan, wall preview) ─

  const handleViewportPointerMove = useCallback(
    (e: React.PointerEvent) => {
      // Pan
      const panState = panRef.current;
      if (panState) {
        const dx = e.clientX - panState.startPointerX;
        const dy = e.clientY - panState.startPointerY;
        if (!didPanRef.current && Math.abs(dx) + Math.abs(dy) > 3) {
          didPanRef.current = true;
        }
        if (didPanRef.current) {
          setPan({ x: panState.startPanX + dx, y: panState.startPanY + dy });
        }
        return;
      }

      // Wall preview
      if ((toolMode === "wall" || toolMode === "divider") && wallStart) {
        const pos = screenToCanvasPct(e.clientX, e.clientY);
        setWallPreview({
          x: snapToGrid(Math.max(0, Math.min(100, pos.x)), snapEnabled),
          y: snapToGrid(Math.max(0, Math.min(100, pos.y)), snapEnabled),
        });
        return;
      }

      // Table drag
      const drag = dragRef.current;
      if (!drag) return;

      const table = tables.find((t) => t.id === drag.tableId);
      if (!table) return;

      // Movement in screen px → convert to canvas %
      const dx = e.clientX - drag.startPointerX;
      const dy = e.clientY - drag.startPointerY;

      // Only count as drag if moved more than 3px
      if (!didDragRef.current && Math.abs(dx) + Math.abs(dy) > 3) {
        didDragRef.current = true;
      }
      if (!didDragRef.current) return;

      const dxPct = (dx / zoom / canvasSize.w) * 100;
      const dyPct = (dy / zoom / canvasSize.h) * 100;
      const { w, h } = getTableDims(table);
      let newX = Math.max(0, Math.min(100 - w, drag.startPosX + dxPct));
      let newY = Math.max(0, Math.min(100 - h, drag.startPosY + dyPct));

      newX = snapToGrid(newX, snapEnabled);
      newY = snapToGrid(newY, snapEnabled);

      // Move the wrapper div directly for smooth visual feedback
      const canvas = canvasRef.current;
      if (canvas) {
        const wrapper = canvas.querySelector<HTMLElement>(
          `[data-table-id="${drag.tableId}"]`,
        );
        if (wrapper) {
          wrapper.style.left = `${(newX / 100) * canvasSize.w}px`;
          wrapper.style.top = `${(newY / 100) * canvasSize.h}px`;
        }
      }

      dragRef.current = { ...drag, pendingX: newX, pendingY: newY };
    },
    [tables, snapEnabled, toolMode, wallStart, zoom, canvasSize, screenToCanvasPct],
  );

  const handleViewportPointerUp = useCallback(async () => {
    // End pan
    if (panRef.current) {
      panRef.current = null;
      return;
    }

    // End table drag
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pendingX === undefined || drag.pendingY === undefined) return;
    await updateTablePosition(
      drag.tableId,
      Math.round(drag.pendingX),
      Math.round(drag.pendingY),
    );
  }, [updateTablePosition]);

  // ── Viewport pointer down (pan on left-click empty space or middle-click) ─

  const handleViewportPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Middle-click always pans, left-click pans on empty canvas in select mode
      // (Tables stopPropagation on their pointerDown so this only fires for empty space)
      if (e.button === 1 || (e.button === 0 && toolMode === "select")) {
        if (e.button === 1) e.preventDefault();
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        didPanRef.current = false;
        panRef.current = {
          startPointerX: e.clientX,
          startPointerY: e.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
        };
      }
    },
    [pan, toolMode],
  );

  // ── Canvas click (wall drawing + deselect) ────────────────────────

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent) => {
      // Ignore if we just finished a drag or pan
      if (didDragRef.current) {
        didDragRef.current = false;
        return;
      }
      if (didPanRef.current) {
        didPanRef.current = false;
        return;
      }

      if (toolMode === "wall" || toolMode === "divider") {
        const pos = screenToCanvasPct(e.clientX, e.clientY);
        const snappedX = snapToGrid(Math.max(0, Math.min(100, pos.x)), snapEnabled);
        const snappedY = snapToGrid(Math.max(0, Math.min(100, pos.y)), snapEnabled);

        if (!wallStart) {
          setWallStart({ x: snappedX, y: snappedY });
          setWallPreview(null);
        } else {
          const newEl: FloorPlanElement = {
            id: crypto.randomUUID(),
            type: toolMode,
            x1: wallStart.x,
            y1: wallStart.y,
            x2: snappedX,
            y2: snappedY,
          };
          updateFloorPlanElements([...floorPlanElements, newEl]);
          setWallStart(null);
          setWallPreview(null);
        }
        return;
      }

      // Deselect table and element (only if click was on empty canvas, not on a table)
      setSelectedTableId(null);
      setSelectedElementId(null);
    },
    [toolMode, wallStart, snapEnabled, floorPlanElements, updateFloorPlanElements, screenToCanvasPct],
  );

  // ── Table click (select/deselect) ─────────────────────────────────

  const handleTableClick = useCallback(
    (e: React.MouseEvent, tableId: string) => {
      if (toolMode !== "select") return;
      e.stopPropagation(); // prevent canvas deselect
      // If we just dragged, don't toggle
      if (didDragRef.current) {
        didDragRef.current = false;
        return;
      }
      // Selection was already set in pointerDown, nothing extra to do
    },
    [toolMode],
  );

  // ── Delete floor plan element ─────────────────────────────────────

  const deleteElement = useCallback(
    (id: string) => {
      updateFloorPlanElements(floorPlanElements.filter((el) => el.id !== id));
    },
    [floorPlanElements, updateFloorPlanElements],
  );

  // Place unplaced table onto canvas at a free spot
  const placeTable = useCallback(
    async (tableId: string) => {
      const table = tables.find((t) => t.id === tableId);
      if (!table) return;
      const occupied = placedTables.map((t) => ({
        x: t.posX!,
        y: t.posY!,
        ...getTableDims(t),
      }));
      let px = 5, py = 5;
      outer: for (let col = 0; col < 8; col++) {
        for (let row = 0; row < 8; row++) {
          const tx = snapToGrid(5 + col * 13, snapEnabled);
          const ty = snapToGrid(5 + row * 11, snapEnabled);
          const { w, h } = getTableDims(table);
          const clash = occupied.some(
            (o) =>
              tx < o.x + o.w + 2 && tx + w > o.x - 2 &&
              ty < o.y + o.h + 2 && ty + h > o.y - 2,
          );
          if (!clash) { px = tx; py = ty; break outer; }
        }
      }
      await updateTablePosition(tableId, px, py);
    },
    [tables, placedTables, updateTablePosition, snapEnabled],
  );

  const rotateTable = useCallback(async () => {
    if (!selectedTableId) return;
    const t = tables.find((x) => x.id === selectedTableId);
    if (!t) return;
    await updateTable(selectedTableId, { rotation: ((t.rotation ?? 0) + 90) % 360 });
  }, [selectedTableId, tables, updateTable]);

  const cycleSize = useCallback(async () => {
    if (!selectedTableId) return;
    const t = tables.find((x) => x.id === selectedTableId);
    if (!t) return;
    const sizes: TableSize[] = ["sm", "md", "lg"];
    const idx = sizes.indexOf(t.size ?? "md");
    const next = sizes[(idx + 1) % sizes.length];
    await updateTable(selectedTableId, { size: next });
  }, [selectedTableId, tables, updateTable]);

  // Keyboard shortcuts: Escape to cancel/deselect, Delete/Backspace to delete selected element
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setWallStart(null);
        setWallPreview(null);
        setSelectedElementId(null);
        if (toolMode !== "select") setToolMode("select");
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedElementId) {
        // Don't delete if user is typing in an input
        if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
        e.preventDefault();
        deleteElement(selectedElementId);
        setSelectedElementId(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toolMode, selectedElementId, deleteElement]);

  // Prevent default on middle-click (autoscroll)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const prevent = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    vp.addEventListener("mousedown", prevent);
    return () => vp.removeEventListener("mousedown", prevent);
  }, []);

  const zoomPct = Math.round(zoom * 100);

  return (
    <div className="flex flex-col gap-4">
      {/* Area tabs */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {areaOptions.map((a) => (
          <button
            key={a.id}
            onClick={() => { setSelectedAreaId(a.id); setSelectedTableId(null); }}
            className={cn(
              "px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] transition-colors",
              selectedAreaId === a.id
                ? "bg-[var(--color-primary)] text-white"
                : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
            )}
          >
            {a.name}
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-1.5 min-h-[28px] flex-wrap">
        {/* Tool mode buttons */}
        {!readOnly && (
        <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
          <button
            onClick={() => { setToolMode("select"); setWallStart(null); setWallPreview(null); setSelectedElementId(null); }}
            className={cn(
              "flex items-center gap-1 px-2.5 h-7 text-xs",
              toolMode === "select"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
            )}
            title="Auswahl"
          >
            <MousePointer2 className="w-3 h-3" />
          </button>
          <button
            onClick={() => { setToolMode("wall"); setSelectedTableId(null); setSelectedElementId(null); setWallStart(null); setWallPreview(null); }}
            className={cn(
              "flex items-center gap-1 px-2.5 h-7 text-xs border-l border-[var(--color-outline-variant)]/20",
              toolMode === "wall"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
            )}
            title="Wand zeichnen"
          >
            <Minus className="w-3 h-3" strokeWidth={3} />
            <span className="hidden sm:inline">Wand</span>
          </button>
          <button
            onClick={() => { setToolMode("divider"); setSelectedTableId(null); setSelectedElementId(null); setWallStart(null); setWallPreview(null); }}
            className={cn(
              "flex items-center gap-1 px-2.5 h-7 text-xs border-l border-[var(--color-outline-variant)]/20",
              toolMode === "divider"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
            )}
            title="Raumteiler zeichnen"
          >
            <Minus className="w-3 h-3" strokeWidth={1.5} strokeDasharray="3 2" />
            <span className="hidden sm:inline">Teiler</span>
          </button>
        </div>
        )}

        {/* Snap toggle */}
        {!readOnly && (
        <button
          onClick={() => setSnapEnabled((s) => !s)}
          className={cn(
            "flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs",
            snapEnabled
              ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
          )}
          title={snapEnabled ? "Raster aus" : "Raster an"}
        >
          <Magnet className="w-3 h-3" />
          <span className="hidden sm:inline">Raster</span>
        </button>
        )}

        {/* Seat toggle */}
        <button
          onClick={() => setShowSeats((s) => !s)}
          className={cn(
            "flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs",
            showSeats
              ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
              : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
          )}
          title={showSeats ? "Stühle ausblenden" : "Stühle einblenden"}
        >
          <Armchair className="w-3 h-3" />
          <span className="hidden sm:inline">Stühle</span>
        </button>

        {/* Zoom controls */}
        <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
          <button
            onClick={zoomOut}
            disabled={zoom <= MIN_ZOOM}
            className="flex items-center px-2 h-7 text-xs text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30"
            title="Herauszoomen"
          >
            <ZoomOut className="w-3 h-3" />
          </button>
          <button
            onClick={resetView}
            className="flex items-center px-2 h-7 text-xs text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] border-x border-[var(--color-outline-variant)]/20 min-w-[3rem] justify-center tabular-nums"
            title="Ansicht zurücksetzen"
          >
            {zoomPct}%
          </button>
          <button
            onClick={zoomIn}
            disabled={zoom >= MAX_ZOOM}
            className="flex items-center px-2 h-7 text-xs text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)] disabled:opacity-30"
            title="Hineinzoomen"
          >
            <ZoomIn className="w-3 h-3" />
          </button>
        </div>

        {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
          <button
            onClick={resetView}
            className="flex items-center gap-1 px-2.5 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
            title="Ansicht zurücksetzen"
          >
            <Maximize className="w-3 h-3" />
          </button>
        )}

        {/* Selected table actions */}
        {selectedTableId && toolMode === "select" && !readOnly && (
          <>
            <div className="w-px h-5 bg-[var(--color-outline-variant)]/30 mx-1" />
            <button
              onClick={rotateTable}
              className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
            >
              <RotateCw className="w-3 h-3" />
              Drehen
            </button>
            <button
              onClick={cycleSize}
              className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              title="Größe ändern (S → M → L)"
            >
              {SIZE_LABELS[tables.find((t) => t.id === selectedTableId)?.size ?? "md"] || "M"}
              →
              {SIZE_LABELS[
                (["sm", "md", "lg"] as TableSize[])[
                  ((["sm", "md", "lg"] as TableSize[]).indexOf(
                    tables.find((t) => t.id === selectedTableId)?.size ?? "md",
                  ) + 1) % 3
                ]
              ]}
            </button>
            {onEditTable && (
              <button
                onClick={() => {
                  const t = tables.find((x) => x.id === selectedTableId);
                  if (t && onEditTable) onEditTable(t);
                }}
                className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              >
                Bearbeiten
              </button>
            )}
          </>
        )}

        {/* Read-only: status picker for selected table */}
        {selectedTableId && readOnly && (
          <>
            <div className="w-px h-5 bg-[var(--color-outline-variant)]/30 mx-1" />
            <span className="text-xs text-[var(--color-on-surface-variant)]">
              {tables.find((t) => t.id === selectedTableId)?.name}:
            </span>
            <div className="flex items-center rounded-md bg-[var(--color-surface-container)] overflow-hidden">
              {(Object.entries(STATUS_LABELS) as [TableStatus, string][]).map(([s, label], i) => {
                const current = tables.find((t) => t.id === selectedTableId)?.status === s;
                return (
                  <button
                    key={s}
                    onClick={() => updateTableStatus(selectedTableId, s)}
                    className={cn(
                      "flex items-center gap-1 px-2.5 h-7 text-xs",
                      i > 0 && "border-l border-[var(--color-outline-variant)]/20",
                      current
                        ? "bg-[var(--color-primary)] text-white"
                        : "text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
                    )}
                  >
                    <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Selected element actions */}
        {selectedElementId && !readOnly && (
          <>
            <div className="w-px h-5 bg-[var(--color-outline-variant)]/30 mx-1" />
            <span className="text-xs text-[var(--color-on-surface-variant)]">
              {floorPlanElements.find((el) => el.id === selectedElementId)?.type === "wall" ? "Wand" : "Trennlinie"} ausgewählt
            </span>
            <button
              onClick={() => { deleteElement(selectedElementId); setSelectedElementId(null); }}
              className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-[var(--color-error)] bg-[var(--color-surface-container)] hover:bg-[var(--color-error-container)]"
              title="Ausgewähltes Element löschen (Entf)"
            >
              <Trash2 className="w-3 h-3" />
              Löschen
            </button>
          </>
        )}

        {/* Clear all walls */}
        {floorPlanElements.length > 0 && !readOnly && (
          <>
            <div className="w-px h-5 bg-[var(--color-outline-variant)]/30 mx-1" />
            <button
              onClick={() => updateFloorPlanElements([])}
              className="flex items-center gap-1.5 px-2.5 h-7 rounded-md text-xs text-[var(--color-error)] bg-[var(--color-surface-container)] hover:bg-[var(--color-error-container)]"
              title="Alle Wände löschen"
            >
              <Trash2 className="w-3 h-3" />
              <span className="hidden sm:inline">Wände</span>
            </button>
          </>
        )}

        {/* Legend */}
        <div className="ml-auto flex items-center gap-3 text-xs text-[var(--color-on-surface-variant)]">
          {(Object.entries(STATUS_LABELS) as [TableStatus, string][]).map(
            ([s, label]) => (
              <span key={s} className="flex items-center gap-1">
                <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />
                {label}
              </span>
            ),
          )}
          {placedTables.some((t) => t.combinableWith.length > 0) && (
            <span className="flex items-center gap-1.5">
              <svg width="20" height="8">
                <line x1="0" y1="4" x2="20" y2="4"
                  stroke="var(--color-primary)" strokeWidth="1.5"
                  strokeDasharray="4 3" strokeOpacity="0.6"
                />
              </svg>
              Kombinierbar
            </span>
          )}
        </div>
      </div>

      {/* Drawing hint */}
      {(toolMode === "wall" || toolMode === "divider") && (
        <p className="text-xs text-[var(--color-on-surface-variant)] -mt-2">
          {wallStart
            ? "Klicke, um den Endpunkt zu setzen. Esc zum Abbrechen."
            : `Klicke auf den Plan, um eine ${toolMode === "wall" ? "Wand" : "Trennlinie"} zu beginnen.`}
        </p>
      )}

      {/* Viewport (clips + receives scroll/pan events) */}
      <div
        ref={viewportRef}
        className={cn(
          "relative rounded-xl overflow-hidden select-none border border-[var(--color-outline-variant)]",
          (toolMode === "wall" || toolMode === "divider") && "cursor-crosshair",
        )}
        style={{
          background: "var(--color-surface-dim)",
          aspectRatio: "5 / 3",
          minHeight: 320,
        }}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerLeave={handleViewportPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Pan hint when zoomed */}
        {zoom > 1 && (
          <div className="absolute top-2 left-2 z-20 px-2 py-1 rounded bg-[var(--color-surface-container)]/80 text-[10px] text-[var(--color-on-surface-variant)] pointer-events-none">
            Freie Fläche ziehen zum Verschieben
          </div>
        )}

        {/* Transformed canvas */}
        <div
          ref={canvasRef}
          className="absolute inset-0"
          style={{
            transformOrigin: "0 0",
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            willChange: zoom !== 1 ? "transform" : undefined,
          }}
          onClick={handleCanvasClick}
        >
          {/* Snap grid */}
          <SnapGrid canvasW={canvasSize.w} canvasH={canvasSize.h} visible={snapEnabled} />

          {/* Floor plan elements (walls, dividers) */}
          <WallLines
            elements={floorPlanElements}
            canvasW={canvasSize.w}
            canvasH={canvasSize.h}
            onSelectElement={toolMode === "select" ? (id) => { setSelectedElementId(id); setSelectedTableId(null); } : undefined}
            selectedElementId={selectedElementId}
            interactive={toolMode === "select"}
          />

          {/* Wall preview while drawing */}
          {wallStart && (
            <svg
              className="absolute inset-0 pointer-events-none"
              width={canvasSize.w}
              height={canvasSize.h}
              style={{ zIndex: 5 }}
            >
              <circle
                cx={(wallStart.x / 100) * canvasSize.w}
                cy={(wallStart.y / 100) * canvasSize.h}
                r={4 / zoom}
                fill="var(--color-primary)"
                fillOpacity={0.6}
              />
              {wallPreview && (
                <line
                  x1={(wallStart.x / 100) * canvasSize.w}
                  y1={(wallStart.y / 100) * canvasSize.h}
                  x2={(wallPreview.x / 100) * canvasSize.w}
                  y2={(wallPreview.y / 100) * canvasSize.h}
                  stroke="var(--color-primary)"
                  strokeWidth={(toolMode === "wall" ? 4 : 2) / zoom}
                  strokeDasharray={toolMode === "divider" ? "6 4" : undefined}
                  strokeOpacity={0.6}
                  strokeLinecap="round"
                />
              )}
            </svg>
          )}

          {/* Combination lines */}
          <CombinationLines tables={placedTables} canvasW={canvasSize.w} canvasH={canvasSize.h} />

          {/* Table tokens */}
          {placedTables.map((table) => {
            const { w, h } = getTableDims(table);
            const leftPx = (table.posX! / 100) * canvasSize.w;
            const topPx = (table.posY! / 100) * canvasSize.h;
            const rectW = (w / 100) * canvasSize.w;
            const rectH = (h / 100) * canvasSize.h;
            // Round tables: use smaller axis so area matches rect tables of equivalent size
            const widthPx = table.shape === "round" ? Math.min(rectW, rectH) : rectW;
            const heightPx = table.shape === "round" ? widthPx : rectH;
            // Text scales off the rect-equivalent width so round text stays the same size
            const textRefPx = rectW;

            return (
              <div
                key={table.id}
                data-table-id={table.id}
                style={{
                  position: "absolute",
                  left: leftPx,
                  top: topPx,
                  width: widthPx,
                  height: heightPx,
                  zIndex: selectedTableId === table.id ? 10 : 2,
                  cursor: toolMode === "select" ? "grab" : undefined,
                  transform: `rotate(${table.rotation ?? 0}deg)`,
                  touchAction: "none",
                }}
                onPointerDown={(e) => handleTablePointerDown(e, table)}
                onClick={(e) => handleTableClick(e, table.id)}
              >
                <TableToken
                  table={table}
                  isSelected={selectedTableId === table.id}
                  wPx={widthPx}
                  hPx={heightPx}
                  textRefPx={textRefPx}
                  showSeats={showSeats}
                />
              </div>
            );
          })}

          {/* Empty state */}
          {placedTables.length === 0 && floorPlanElements.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none">
              <Armchair className="w-12 h-12 text-[var(--color-outline-variant)]" />
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                Noch keine Tische platziert
              </p>
              {!readOnly && (
                <p className="text-xs text-[var(--color-on-surface-variant)] opacity-70">
                  Tische aus der Liste unten auf den Plan hinzufügen
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Unplaced tables panel */}
      {unplacedTables.length > 0 && !readOnly && (
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
            Nicht platziert ({unplacedTables.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unplacedTables.map((t) => (
              <button
                key={t.id}
                onClick={() => placeTable(t.id)}
                title="Auf Plan platzieren"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              >
                {t.shape === "round" ? (
                  <div className="w-5 h-5 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50 flex-shrink-0" />
                ) : (
                  <div className="w-6 h-4 rounded-sm bg-[var(--color-on-surface-variant)] opacity-40 flex-shrink-0" />
                )}
                <span className="text-xs font-medium text-[var(--color-on-surface)]">{t.name}</span>
                <span className="text-xs text-[var(--color-on-surface-variant)]">
                  {t.minCapacity}–{t.maxCapacity}P
                </span>
                <span className="text-xs text-[var(--color-on-surface-variant)] font-bold">
                  {SIZE_LABELS[t.size ?? "md"]}
                </span>
                <span className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", STATUS_COLORS[t.status].dot)} />
              </button>
            ))}
            <button
              onClick={onAddTable}
              className="flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="text-xs font-bold uppercase tracking-[0.05em]">Neuer Tisch</span>
            </button>
          </div>
        </div>
      )}

      {unplacedTables.length === 0 && !readOnly && onAddTable && (
        <button
          onClick={onAddTable}
          className="self-start flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="text-xs font-bold uppercase tracking-[0.05em]">Neuer Tisch</span>
        </button>
      )}
    </div>
  );
}
