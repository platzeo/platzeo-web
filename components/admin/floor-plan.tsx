"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { Plus, RotateCw, Armchair } from "lucide-react";
import { useAdminStore } from "@/lib/store";
import type { Table, TableStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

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

// Table size as % of canvas (width × height)
const TABLE_DIMS: Record<Table["shape"], { w: number; h: number }> = {
  rect: { w: 10, h: 7 },
  round: { w: 7, h: 7 },
};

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
    const { w: tw, h: th } = TABLE_DIMS[t.shape];
    const cx1 = ((t.posX + tw / 2) / 100) * canvasW;
    const cy1 = ((t.posY + th / 2) / 100) * canvasH;

    for (const otherId of t.combinableWith) {
      const pairKey = [t.id, otherId].sort().join(":");
      if (drawn.has(pairKey)) continue;
      const other = tables.find((o) => o.id === otherId);
      if (!other || other.posX == null || other.posY == null) continue;
      const { w: ow, h: oh } = TABLE_DIMS[other.shape];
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
            x1={l.x1}
            y1={l.y1}
            x2={l.x2}
            y2={l.y2}
            stroke="var(--color-primary)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            strokeOpacity={0.5}
          />
          <circle
            cx={(l.x1 + l.x2) / 2}
            cy={(l.y1 + l.y2) / 2}
            r={4}
            fill="var(--color-primary)"
            fillOpacity={0.25}
            stroke="var(--color-primary)"
            strokeWidth={1}
          />
        </g>
      ))}
    </svg>
  );
}

// ── Table token (fills its absolutely-positioned wrapper) ─────────────

function TableToken({
  table,
  isSelected,
  wPx,
}: {
  table: Table;
  isSelected: boolean;
  wPx: number;
}) {
  const colors = STATUS_COLORS[table.status];
  const isRound = table.shape === "round";
  const fontSize = Math.max(9, wPx * 0.11);
  const subSize = Math.max(8, wPx * 0.09);
  const dotSize = Math.max(4, wPx * 0.07);

  return (
    <div
      className={cn(
        "w-full h-full border-2 flex flex-col items-center justify-center relative select-none transition-shadow",
        colors.bg,
        isSelected ? "border-[var(--color-primary)] shadow-lg" : colors.border,
        isRound ? "rounded-full" : "rounded-md",
      )}
      style={{
        boxShadow: isSelected
          ? "0 0 0 2px var(--color-primary), var(--shadow-ambient)"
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
      {/* Status dot */}
      <span
        className={cn("absolute top-1 right-1 rounded-full", colors.dot)}
        style={{ width: dotSize, height: dotSize }}
      />
      {/* Combination badge */}
      {table.combinableWith.length > 0 && (
        <span
          className="absolute bottom-1 left-1 rounded-sm bg-[var(--color-primary)] opacity-70"
          style={{ width: dotSize, height: dotSize }}
          title="Kombinierbar"
        />
      )}
    </div>
  );
}

// ── Main FloorPlanView ────────────────────────────────────────────────

interface FloorPlanViewProps {
  onEditTable: (table: Table) => void;
  onAddTable: () => void;
}

export function FloorPlanView({ onEditTable, onAddTable }: FloorPlanViewProps) {
  const { tables, areas, updateTablePosition, updateTable } = useAdminStore();

  const [selectedAreaId, setSelectedAreaId] = useState<string>("all");
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 900, h: 540 });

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

  // Measure canvas
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setCanvasSize({ w: el.clientWidth, h: el.clientHeight }),
    );
    ro.observe(el);
    setCanvasSize({ w: el.clientWidth, h: el.clientHeight });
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

  // ── Drag ──────────────────────────────────────────────────────────

  const handlePointerDown = useCallback(
    (e: React.PointerEvent, table: Table) => {
      e.stopPropagation();
      (e.target as Element).setPointerCapture(e.pointerId);
      dragRef.current = {
        tableId: table.id,
        startPointerX: e.clientX,
        startPointerY: e.clientY,
        startPosX: table.posX ?? 0,
        startPosY: table.posY ?? 0,
      };
      setSelectedTableId(table.id);
    },
    [],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const table = tables.find((t) => t.id === drag.tableId);
      if (!table) return;

      const dx = e.clientX - drag.startPointerX;
      const dy = e.clientY - drag.startPointerY;
      const dxPct = (dx / canvas.clientWidth) * 100;
      const dyPct = (dy / canvas.clientHeight) * 100;
      const { w, h } = TABLE_DIMS[table.shape];
      const newX = Math.max(0, Math.min(100 - w, drag.startPosX + dxPct));
      const newY = Math.max(0, Math.min(100 - h, drag.startPosY + dyPct));

      // Move the wrapper div directly for smooth dragging
      const wrapper = canvas.querySelector<HTMLElement>(
        `[data-table-id="${drag.tableId}"]`,
      );
      if (wrapper) {
        wrapper.style.left = `${(newX / 100) * canvas.clientWidth}px`;
        wrapper.style.top = `${(newY / 100) * canvas.clientHeight}px`;
      }

      dragRef.current = { ...drag, pendingX: newX, pendingY: newY };
    },
    [tables],
  );

  const handlePointerUp = useCallback(async () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pendingX === undefined || drag.pendingY === undefined)
      return;
    await updateTablePosition(
      drag.tableId,
      Math.round(drag.pendingX),
      Math.round(drag.pendingY),
    );
  }, [updateTablePosition]);

  // Place unplaced table onto canvas at a free spot
  const placeTable = useCallback(
    async (tableId: string) => {
      const table = tables.find((t) => t.id === tableId);
      if (!table) return;
      const occupied = placedTables.map((t) => ({
        x: t.posX!,
        y: t.posY!,
        ...TABLE_DIMS[t.shape],
      }));
      let px = 5,
        py = 5;
      outer: for (let col = 0; col < 8; col++) {
        for (let row = 0; row < 8; row++) {
          const tx = 5 + col * 13;
          const ty = 5 + row * 11;
          const { w, h } = TABLE_DIMS[table.shape];
          const clash = occupied.some(
            (o) =>
              tx < o.x + o.w + 2 &&
              tx + w > o.x - 2 &&
              ty < o.y + o.h + 2 &&
              ty + h > o.y - 2,
          );
          if (!clash) {
            px = tx;
            py = ty;
            break outer;
          }
        }
      }
      await updateTablePosition(tableId, px, py);
    },
    [tables, placedTables, updateTablePosition],
  );

  // Rotate selected table by 90°
  const rotateTable = useCallback(async () => {
    if (!selectedTableId) return;
    const t = tables.find((x) => x.id === selectedTableId);
    if (!t) return;
    await updateTable(selectedTableId, {
      rotation: ((t.rotation ?? 0) + 90) % 360,
    });
  }, [selectedTableId, tables, updateTable]);

  return (
    <div className="flex flex-col gap-4">
      {/* Area tabs */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {areaOptions.map((a) => (
          <button
            key={a.id}
            onClick={() => {
              setSelectedAreaId(a.id);
              setSelectedTableId(null);
            }}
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
      <div className="flex items-center gap-2 min-h-[28px]">
        {selectedTableId && (
          <>
            <button
              onClick={rotateTable}
              className="flex items-center gap-1.5 px-3 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] transition-colors"
            >
              <RotateCw className="w-3 h-3" />
              Drehen
            </button>
            <button
              onClick={() => {
                const t = tables.find((x) => x.id === selectedTableId);
                if (t) onEditTable(t);
              }}
              className="flex items-center gap-1.5 px-3 h-7 rounded-md text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] transition-colors"
            >
              Bearbeiten
            </button>
          </>
        )}
        {/* Legend */}
        <div className="ml-auto flex items-center gap-3 text-xs text-[var(--color-on-surface-variant)]">
          {(Object.entries(STATUS_LABELS) as [TableStatus, string][]).map(
            ([s, label]) => (
              <span key={s} className="flex items-center gap-1">
                <span
                  className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)}
                />
                {label}
              </span>
            ),
          )}
          {placedTables.some((t) => t.combinableWith.length > 0) && (
            <span className="flex items-center gap-1.5">
              <svg width="20" height="8">
                <line
                  x1="0"
                  y1="4"
                  x2="20"
                  y2="4"
                  stroke="var(--color-primary)"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                  strokeOpacity="0.6"
                />
              </svg>
              Kombinierbar
            </span>
          )}
        </div>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        className="relative rounded-xl overflow-hidden select-none"
        style={{
          background: "var(--color-surface-dim)",
          aspectRatio: "5 / 3",
          minHeight: 320,
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={() => setSelectedTableId(null)}
      >
        {/* Subtle dot grid */}
        <div
          className="absolute inset-0 pointer-events-none opacity-20"
          style={{
            backgroundImage:
              "radial-gradient(circle, var(--color-outline-variant) 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
        />

        {/* Combination lines */}
        <CombinationLines
          tables={placedTables}
          canvasW={canvasSize.w}
          canvasH={canvasSize.h}
        />

        {/* Table tokens - wrapper owns absolute position, token fills it */}
        {placedTables.map((table) => {
          const { w, h } = TABLE_DIMS[table.shape];
          const leftPx = (table.posX! / 100) * canvasSize.w;
          const topPx = (table.posY! / 100) * canvasSize.h;
          const widthPx = (w / 100) * canvasSize.w;
          const heightPx = (h / 100) * canvasSize.h;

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
                cursor: "grab",
                transform: `rotate(${table.rotation ?? 0}deg)`,
                touchAction: "none",
              }}
              onPointerDown={(e) => handlePointerDown(e, table)}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedTableId((prev) =>
                  prev === table.id ? null : table.id,
                );
              }}
            >
              <TableToken
                table={table}
                isSelected={selectedTableId === table.id}
                wPx={widthPx}
              />
            </div>
          );
        })}

        {/* Empty state */}
        {placedTables.length === 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 pointer-events-none">
            <Armchair className="w-12 h-12 text-[var(--color-outline-variant)]" />
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Noch keine Tische platziert
            </p>
            <p className="text-xs text-[var(--color-on-surface-variant)] opacity-70">
              Tische aus der Liste unten auf den Plan hinzufügen
            </p>
          </div>
        )}
      </div>

      {/* Unplaced tables panel */}
      {unplacedTables.length > 0 && (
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
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)] transition-colors"
              >
                {t.shape === "round" ? (
                  <div className="w-5 h-5 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50 flex-shrink-0" />
                ) : (
                  <div className="w-6 h-4 rounded-sm bg-[var(--color-on-surface-variant)] opacity-40 flex-shrink-0" />
                )}
                <span className="text-xs font-medium text-[var(--color-on-surface)]">
                  {t.name}
                </span>
                <span className="text-xs text-[var(--color-on-surface-variant)]">
                  {t.minCapacity}–{t.maxCapacity}P
                </span>
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full flex-shrink-0",
                    STATUS_COLORS[t.status].dot,
                  )}
                />
              </button>
            ))}
            <button
              onClick={onAddTable}
              className="flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="text-xs font-bold uppercase tracking-[0.05em]">
                Neuer Tisch
              </span>
            </button>
          </div>
        </div>
      )}

      {unplacedTables.length === 0 && (
        <button
          onClick={onAddTable}
          className="self-start flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="text-xs font-bold uppercase tracking-[0.05em]">
            Neuer Tisch
          </span>
        </button>
      )}
    </div>
  );
}
