"use client";

import { forwardRef, useMemo } from "react";
import { Gamepad2 } from "lucide-react";
import type { FloorPlanElement, Resource, Table, Area } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  STATUS_COLORS,
  SIZE_LABELS,
  getSeatPositions,
  getTableDims,
  getResourceDims,
} from "./table-dims";
import { polygonCentroid, pointsBounds, pointBelow, labelClearOf, labelFontSize } from "./geometry";
import type { Footprint } from "./geometry";
import type { Selection } from "./types";
import { pickAreaColor, formatMeters } from "./types";
import type { TableTimer } from "./table-timer";
import { isOvertime, timerBadgeText, timerTitle } from "./table-timer";
import { fitName, tokenTextLayout, subTextWidth, type NameText } from "./token-layout";

// ── Grid (SVG <pattern>, scales with zoom, tiles infinitely) ──────────
// The viewBox is updated imperatively by the canvas during pan/zoom (via
// the forwarded ref) so the grid follows the live transform without React
// re-rendering on every pointer move.

type GridLayerProps = {
  visible: boolean;
  step: number;
  worldX: number;
  worldY: number;
  worldW: number;
  worldH: number;
};

export const GridLayer = forwardRef<SVGSVGElement, GridLayerProps>(
  function GridLayer({ visible, step, worldX, worldY, worldW, worldH }, ref) {
    if (!visible) return null;
    const major = step * 5;
    return (
      <svg
        ref={ref}
        className="absolute inset-0 pointer-events-none"
        width="100%"
        height="100%"
        viewBox={`${worldX} ${worldY} ${worldW} ${worldH}`}
        preserveAspectRatio="none"
        style={{ zIndex: 0 }}
      >
        <defs>
          <pattern
            id="fp-grid-minor"
            width={step}
            height={step}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${step} 0 L 0 0 0 ${step}`}
              fill="none"
              stroke="var(--color-outline-variant)"
              strokeOpacity="0.18"
              strokeWidth={0.15}
            />
          </pattern>
          <pattern
            id="fp-grid-major"
            width={major}
            height={major}
            patternUnits="userSpaceOnUse"
          >
            <rect width={major} height={major} fill="url(#fp-grid-minor)" />
            <path
              d={`M ${major} 0 L 0 0 0 ${major}`}
              fill="none"
              stroke="var(--color-outline)"
              strokeOpacity="0.28"
              strokeWidth={0.25}
            />
          </pattern>
        </defs>
        <rect x={worldX} y={worldY} width={worldW} height={worldH} fill="url(#fp-grid-major)" />
        {/* Origin axes */}
        <line
          x1={worldX} y1={0} x2={worldX + worldW} y2={0}
          stroke="var(--color-primary)" strokeOpacity={0.25} strokeWidth={0.2}
        />
        <line
          x1={0} y1={worldY} x2={0} y2={worldY + worldH}
          stroke="var(--color-primary)" strokeOpacity={0.25} strokeWidth={0.2}
        />
      </svg>
    );
  },
);

// ── Area shapes (polygons under everything else) ──────────────────────

export function AreaShapeLayer({
  elements,
  areas,
  zoom,
  selection,
  activeAreaId,
}: {
  elements: FloorPlanElement[];
  areas: Area[];
  zoom: number;
  selection: Selection;
  activeAreaId: string | "all";
}) {
  const shapes = elements.filter((e): e is Extract<FloorPlanElement, { type: "areaShape" }> => e.type === "areaShape");
  if (shapes.length === 0) return null;
  return (
    <svg className="absolute inset-0 pointer-events-none overflow-visible" style={{ zIndex: 1 }}>
      {shapes.map((s) => {
        const area = areas.find((a) => a.id === s.areaId);
        const color = s.fillColor ?? area?.color ?? pickAreaColor(s.areaId);
        const pts = s.points.map((p) => `${p.x},${p.y}`).join(" ");
        const isSelected = selection?.kind === "element" && selection.id === s.id;
        const dim = activeAreaId !== "all" && s.areaId !== activeAreaId;
        const centroid = polygonCentroid(s.points);
        return (
          <g key={s.id} opacity={dim ? 0.35 : 1}>
            <polygon
              points={pts}
              fill={color}
              fillOpacity={isSelected ? 0.22 : 0.12}
              stroke={color}
              strokeWidth={(isSelected ? 0.6 : 0.3) / zoom}
              strokeDasharray={`${0.8 / zoom} ${0.6 / zoom}`}
            />
            {area && (
              <text
                x={centroid.x}
                y={centroid.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={2.2}
                fontWeight={700}
                fill={color}
                opacity={0.7}
              >
                {area.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ── Walls + dividers (polylines) ──────────────────────────────────────

export function WallLayer({
  elements,
  zoom,
  selection,
}: {
  elements: FloorPlanElement[];
  zoom: number;
  selection: Selection;
}) {
  const lines = elements.filter(
    (e): e is Extract<FloorPlanElement, { type: "wall" | "divider" }> =>
      e.type === "wall" || e.type === "divider",
  );
  if (lines.length === 0) return null;
  return (
    <svg
      className="absolute inset-0 overflow-visible"
      style={{ zIndex: 2, pointerEvents: "none" }}
    >
      {lines.map((el) => {
        const isWall = el.type === "wall";
        const isSelected = selection?.kind === "element" && selection.id === el.id;
        const pts = el.points.map((p) => `${p.x},${p.y}`).join(" ");
        const baseStroke = isWall
          ? "var(--color-on-surface)"
          : "var(--color-outline-variant)";
        const widthWorld = (isWall ? (el.thickness ?? 0.6) : 0.35) / Math.max(zoom * 0.2, 0.5);
        return (
          <g key={el.id}>
            {/* Glow when selected */}
            {isSelected && (
              <polyline
                points={pts}
                fill="none"
                stroke="var(--color-primary)"
                strokeOpacity={0.3}
                strokeWidth={widthWorld + 1.5 / zoom}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {/* The line itself */}
            <polyline
              points={pts}
              fill="none"
              stroke={isSelected ? "var(--color-primary)" : baseStroke}
              strokeOpacity={isSelected ? 1 : isWall ? 0.85 : 0.5}
              strokeWidth={widthWorld}
              strokeDasharray={isWall ? undefined : `${0.8 / zoom} ${0.5 / zoom}`}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Vertex handles when selected (visual only — drag handled by canvas) */}
            {isSelected && el.points.map((p, i) => (
              <circle
                key={i}
                cx={p.x}
                cy={p.y}
                r={0.7 / zoom + 0.4}
                fill="var(--color-primary)"
                stroke="white"
                strokeWidth={0.15 / zoom + 0.05}
              />
            ))}
            {/* Length labels per segment when selected (in meters) */}
            {isSelected && el.points.length > 1 && el.points.slice(0, -1).map((p, i) => {
              const next = el.points[i + 1];
              const cx = (p.x + next.x) / 2;
              const cy = (p.y + next.y) / 2;
              const len = Math.hypot(next.x - p.x, next.y - p.y);
              const text = formatMeters(len);
              return (
                <g key={`len-${i}`} style={{ pointerEvents: "none" }}>
                  <rect
                    x={cx - 3.2}
                    y={cy - 1.1}
                    width={6.4}
                    height={2.2}
                    rx={0.4}
                    fill="var(--color-surface-container-highest)"
                    opacity={0.95}
                  />
                  <text
                    x={cx}
                    y={cy}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={1.4}
                    fontWeight={700}
                    fill="var(--color-on-surface)"
                  >
                    {text}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

// ── Doors ─────────────────────────────────────────────────────────────

export function DoorLayer({
  elements,
  zoom,
  selection,
}: {
  elements: FloorPlanElement[];
  zoom: number;
  selection: Selection;
}) {
  const doors = elements.filter((e): e is Extract<FloorPlanElement, { type: "door" }> => e.type === "door");
  if (doors.length === 0) return null;
  return (
    <svg
      className="absolute inset-0 overflow-visible"
      style={{ zIndex: 3, pointerEvents: "none" }}
    >
      {doors.map((d) => {
        const isSelected = selection?.kind === "element" && selection.id === d.id;
        return (
          <g
            key={d.id}
            transform={`translate(${d.x} ${d.y}) rotate(${d.angle})${d.flipped ? " scale(-1, 1)" : ""}`}
          >
            {/* selection highlight covering the door footprint (matches the
                hit area), so a grabbed door reads like a selected table */}
            {isSelected && (
              <rect
                x={-d.width / 2}
                y={0}
                width={d.width}
                height={d.width}
                rx={0.4}
                fill="var(--color-primary)"
                fillOpacity={0.08}
                stroke="var(--color-primary)"
                strokeOpacity={0.5}
                strokeWidth={0.15 / zoom + 0.05}
              />
            )}
            {/* break line behind door */}
            <rect
              x={-d.width / 2}
              y={-0.6 / zoom}
              width={d.width}
              height={1.2 / zoom}
              fill="var(--color-surface-dim)"
            />
            {/* swing arc — quarter circle around the hinge at (-w/2, 0),
                from closed tip (w/2, 0) to open tip (-w/2, w) */}
            <path
              d={`M ${d.width / 2} 0 A ${d.width} ${d.width} 0 0 1 ${-d.width / 2} ${d.width}`}
              fill="none"
              stroke={isSelected ? "var(--color-primary)" : "var(--color-on-surface-variant)"}
              strokeWidth={0.2 / zoom + 0.05}
              strokeOpacity={0.8}
            />
            {/* the door panel — from hinge to open tip */}
            <line
              x1={-d.width / 2}
              y1={0}
              x2={-d.width / 2}
              y2={d.width}
              stroke={isSelected ? "var(--color-primary)" : "var(--color-on-surface)"}
              strokeWidth={0.4 / zoom + 0.1}
              strokeLinecap="round"
            />
          </g>
        );
      })}
    </svg>
  );
}

// ── Labels ────────────────────────────────────────────────────────────

export function LabelLayer({
  elements,
  selection,
}: {
  elements: FloorPlanElement[];
  selection: Selection;
}) {
  const labels = elements.filter((e): e is Extract<FloorPlanElement, { type: "label" }> => e.type === "label");
  if (labels.length === 0) return null;
  return (
    <svg
      className="absolute inset-0 overflow-visible"
      style={{ zIndex: 4, pointerEvents: "none" }}
    >
      {labels.map((l) => {
        const isSelected = selection?.kind === "element" && selection.id === l.id;
        const fs = labelFontSize(l);
        return (
          <g
            key={l.id}
            transform={`translate(${l.x} ${l.y}) rotate(${l.rotation ?? 0})`}
          >
            <text
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={fs}
              fontWeight={700}
              fill={isSelected ? "var(--color-primary)" : "var(--color-on-surface-variant)"}
              style={{ userSelect: "none" }}
            >
              {l.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ── Combination lines (between paired tables) ─────────────────────────

export function CombinationLayer({ tables }: { tables: Table[] }) {
  const drawn = new Set<string>();
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const t of tables) {
    if (t.posX == null || t.posY == null) continue;
    const { w: tw, h: th } = getTableDims(t);
    const cx1 = t.posX + tw / 2;
    const cy1 = t.posY + th / 2;
    for (const otherId of t.combinableWith) {
      const key = [t.id, otherId].sort().join(":");
      if (drawn.has(key)) continue;
      const other = tables.find((o) => o.id === otherId);
      if (!other || other.posX == null || other.posY == null) continue;
      const { w: ow, h: oh } = getTableDims(other);
      lines.push({ x1: cx1, y1: cy1, x2: other.posX + ow / 2, y2: other.posY + oh / 2 });
      drawn.add(key);
    }
  }
  if (lines.length === 0) return null;
  return (
    <svg className="absolute inset-0 pointer-events-none overflow-visible" style={{ zIndex: 5 }}>
      {lines.map((l, i) => (
        <g key={i}>
          <line
            x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
            stroke="var(--color-primary)"
            strokeWidth={0.25}
            strokeDasharray="0.8 0.6"
            strokeOpacity={0.5}
          />
        </g>
      ))}
    </svg>
  );
}

// ── Table token (HTML inside foreignObject — easier than SVG text) ───

type TableLayerProps = {
  tables: Table[];
  zoom: number;
  panX: number;
  panY: number;
  selection: Selection;
  showSeats: boolean;
  activeAreaId: string | "all";
  tableTimers?: Map<string, TableTimer>;
  /** The live plan: what only matters while editing (size class, the mark
      for combinable tables) is left off the small tables. */
  live?: boolean;
};

export const TableLayer = forwardRef<HTMLDivElement, TableLayerProps>(
  function TableLayer({ tables, zoom, panX, panY, selection, showSeats, activeAreaId, tableTimers, live = false }, ref) {
    // Where the tables stand: a timer written below its table has to keep
    // clear of the others.
    const footprints = useMemo(
      () =>
        tables
          .filter((t) => t.posX != null && t.posY != null)
          .map((t) => ({ id: t.id, x: t.posX!, y: t.posY!, ...getTableDims(t), rotation: t.rotation })),
      [tables],
    );
    return (
      <div
        ref={ref}
        className="absolute inset-0"
        style={{
          zIndex: 6,
          pointerEvents: "none",
          transform: `translate(${panX}px, ${panY}px)`,
          transformOrigin: "0 0",
          willChange: "transform",
        }}
      >
        {tables.map((table) => {
          if (table.posX == null || table.posY == null) return null;
          const { w, h } = getTableDims(table);
          const isSelected = selection?.kind === "table" && selection.id === table.id;
          const dim = activeAreaId !== "all" && table.areaId !== activeAreaId;
          return (
            <TableToken
              key={table.id}
              table={table}
              zoom={zoom}
              w={w}
              h={h}
              isSelected={isSelected}
              showSeats={showSeats}
              dim={dim}
              timer={tableTimers?.get(table.id) ?? null}
              live={live}
              others={footprints}
            />
          );
        })}
      </div>
    );
  },
);

function TableToken({
  table,
  zoom,
  w,
  h,
  isSelected,
  showSeats,
  dim,
  timer,
  live,
  others,
}: {
  table: Table;
  zoom: number;
  w: number;
  h: number;
  isSelected: boolean;
  showSeats: boolean;
  dim: boolean;
  timer: TableTimer | null;
  live: boolean;
  /** All tables on the plan (this one among them). */
  others: (Footprint & { id: string })[];
}) {
  const colors = STATUS_COLORS[table.status];
  const isRound = table.shape === "round";
  // Render at world scale; CSS transform handles the zoom.
  const wPx = w * zoom;
  const hPx = h * zoom;
  const pxPerUnit = zoom;
  // The name, and what fits with it at this size: the seats, or the minutes
  // of the timer. The minutes take the place of the seats, so they are there
  // at every zoom: inside while both lines fit, below the table otherwise.
  // A party that has overstayed gets them larger and in the error colour, on
  // a table whose border says the same.
  const overtime = isOvertime(timer);
  // The text stays upright on a turned table (AO2-08): it is laid out in the
  // box as it appears on screen, which a quarter turn makes h wide and w high.
  const turn = (((table.rotation ?? 0) % 360) + 360) % 360;
  const sideways = Math.round(turn / 90) % 2 === 1;
  const visW = sideways ? hPx : wPx;
  const visH = sideways ? wPx : hPx;
  const subText = timer ? timerBadgeText(timer) : `${table.minCapacity}–${table.maxCapacity}P`;
  const text = tokenTextLayout({
    wPx: visW,
    hPx: visH,
    round: isRound,
    subLength: subText.length,
    timer: timer ? (overtime ? "overtime" : "running") : "none",
  });
  const dotSize = Math.max(4, text.nameSize * 0.55);

  // ── Live timer ring (drains/fills over the slot) ──────────────────
  const timerAccent = timer
    ? timer.urgent
      ? "var(--color-error)"
      : timer.kind === "occupied"
        ? "var(--color-status-seated)"
        : "var(--color-status-pending)"
    : "";
  const ringW = text.ringWidth;
  const ringInset = ringW / 2 + 1;
  // The ring fills up as the slot elapses (full = time's up / arrival due).
  const elapsedPct = timer
    ? Math.max(0, Math.min(100, Math.round((1 - timer.fractionRemaining) * 100)))
    : 0;
  const cx = wPx / 2;
  const cy = hPx / 2;
  const ringR = Math.min(wPx, hPx) / 2 - ringInset;
  // What only the editor shows (the size letter) needs a table of 22 px.
  const tiny = Math.min(wPx, hPx) < 22;

  const seats = useMemo(
    () => (showSeats ? getSeatPositions(table, wPx, hPx) : []),
    [showSeats, table, wPx, hPx],
  );
  // Minutes below the table (below as seen on screen) stand clear of the
  // chairs on that side. Where the next table (or its chairs) is in the way,
  // they are left out: the name stays, and the border still says that the
  // time is over.
  const turnRad = (turn * Math.PI) / 180;
  const seatDrops = seats
    .map((s) => (s.x - wPx / 2) * Math.sin(turnRad) + (s.y - hPx / 2) * Math.cos(turnRad))
    .filter((dy) => dy > visH / 2 + 0.5);
  const belowTop = Math.max(visH + 3, ...seatDrops.map((dy) => visH / 2 + dy + 6));
  const wWorld = sideways ? h : w;
  const hWorld = sideways ? w : h;
  const upright: Footprint = {
    x: table.posX! + w / 2 - wWorld / 2,
    y: table.posY! + h / 2 - hWorld / 2,
    w: wWorld,
    h: hWorld,
    rotation: 0,
  };
  const subPlace =
    timer &&
    text.sub === "below" &&
    !labelClearOf(
      pointBelow(upright, (belowTop - visH + text.subSize / 2) / zoom),
      subTextWidth(subText.length, text.subSize) / zoom,
      text.subSize / zoom,
      0,
      others.filter((o) => o.id !== table.id),
      (showSeats ? 10 : 2) / zoom,
    )
      ? "none"
      : text.sub;

  // A long name shrinks or breaks to stay inside. The seats give way where
  // it would become much smaller for them; the minutes of a party do not.
  const box = { wPx: visW, hPx: visH, round: isRound };
  const alone = fitName(table.name, box, text.nameSize);
  const beside = subPlace === "inside" ? fitName(table.name, box, text.nameSize, text.gap + text.subSize) : alone;
  const showSub = subPlace !== "none" && (!!timer || beside.size > alone.size * 0.8);
  const nameText = showSub ? beside : alone;

  return (
    <div
      data-table-id={table.id}
      style={{
        position: "absolute",
        left: table.posX! * pxPerUnit,
        top: table.posY! * pxPerUnit,
        width: wPx,
        height: hPx,
        opacity: dim ? 0.4 : 1,
        zIndex: isSelected ? 10 : 2,
        transform: `rotate(${table.rotation ?? 0}deg)`,
        transformOrigin: "center",
        touchAction: "none",
        pointerEvents: "none",
      }}
    >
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
          isRound ? "rounded-full" : "rounded-md",
        )}
        style={{
          backgroundColor: colors.bg,
          // Overtime keeps the red border; a blocked table gets a neutral
          // dashed one, so the two no longer look alike (AO2-08).
          borderColor: isSelected
            ? "var(--color-primary)"
            : overtime
              ? "var(--color-error)"
              : table.status === "maintenance"
                ? "var(--color-outline)"
                : colors.border,
          borderStyle: table.status === "maintenance" && !isSelected && !overtime ? "dashed" : "solid",
          boxShadow: isSelected
            ? "0 0 0 2px var(--color-primary)"
            : undefined,
        }}
      >
        {timer && text.ring && (
          <svg
            className="absolute inset-0 pointer-events-none"
            width={wPx}
            height={hPx}
            viewBox={`0 0 ${wPx} ${hPx}`}
            style={{ overflow: "visible" }}
          >
            {isRound ? (
              <>
                <circle
                  cx={cx} cy={cy} r={ringR}
                  fill="none" stroke={timerAccent} strokeOpacity={0.18} strokeWidth={ringW}
                />
                <circle
                  cx={cx} cy={cy} r={ringR}
                  fill="none" stroke={timerAccent} strokeWidth={ringW}
                  strokeLinecap="round" pathLength={100}
                  strokeDasharray={`${elapsedPct} 100`}
                  transform={`rotate(-90 ${cx} ${cy})`}
                />
              </>
            ) : (
              <>
                <rect
                  x={ringInset} y={ringInset}
                  width={wPx - 2 * ringInset} height={hPx - 2 * ringInset}
                  rx={6} ry={6}
                  fill="none" stroke={timerAccent} strokeOpacity={0.18} strokeWidth={ringW}
                />
                <rect
                  x={ringInset} y={ringInset}
                  width={wPx - 2 * ringInset} height={hPx - 2 * ringInset}
                  rx={6} ry={6}
                  fill="none" stroke={timerAccent} strokeWidth={ringW}
                  strokeLinecap="round" pathLength={100}
                  strokeDasharray={`${elapsedPct} 100`}
                />
              </>
            )}
          </svg>
        )}
        {/* Upright on screen whatever the turn of the table. */}
        <div
          className="absolute flex flex-col items-center justify-center"
          style={{
            left: (wPx - 4 - visW) / 2,
            top: (hPx - 4 - visH) / 2,
            width: visW,
            height: visH,
            transform: turn ? `rotate(${-turn}deg)` : undefined,
          }}
          data-token-text
        >
        <TokenName text={nameText} />
        {timer && subPlace !== "none" && (
          <p
            className={cn(
              "text-center leading-none font-bold tabular-nums whitespace-nowrap",
              subPlace === "below" && "absolute left-1/2 -translate-x-1/2",
            )}
            style={
              subPlace === "below"
                ? {
                    fontSize: text.subSize,
                    color: timerAccent,
                    // Measured from the top of the table as seen on screen.
                    top: belowTop,
                    // Keeps the figures readable on grid lines and walls.
                    textShadow: "0 0 2px var(--color-surface-dim), 0 0 2px var(--color-surface-dim), 0 0 3px var(--color-surface-dim)",
                  }
                : { fontSize: text.subSize, color: timerAccent, marginTop: text.gap }
            }
            title={timerTitle(timer)}
            data-timer={overtime ? "overtime" : timer.kind}
          >
            {subText}
          </p>
        )}
        {!timer && showSub && (
          <p
            className="text-[var(--color-on-surface-variant)] text-center leading-none"
            style={{ fontSize: text.subSize, marginTop: text.gap }}
          >
            {subText}
          </p>
        )}
        </div>
        {/* The border and the fill carry the status too; on a table under
            26 px the dot would only sit on the name. */}
        {Math.min(wPx, hPx) >= 26 && (
          <span
            className={cn("absolute top-1 right-1 rounded-full", colors.dot)}
            style={{ width: dotSize, height: dotSize }}
          />
        )}
        {!live && table.combinableWith.length > 0 && (
          <span
            className="absolute bottom-1 left-1 rounded-sm bg-[var(--color-primary)] opacity-70"
            style={{ width: dotSize, height: dotSize }}
            title="Kombinierbar"
          />
        )}
        {!live && !tiny && (
          <span
            className="absolute bottom-0.5 right-0.5 text-[var(--color-on-surface-variant)] opacity-50 font-bold"
            style={{ fontSize: Math.max(7, wPx * 0.07) }}
          >
            {SIZE_LABELS[table.size ?? "md"]}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Activity token (resources placed on the floor plan) ──────────────

type ActivityLayerProps = {
  resources: Resource[];
  zoom: number;
  panX: number;
  panY: number;
  selection: Selection;
};

export const ActivityLayer = forwardRef<HTMLDivElement, ActivityLayerProps>(
  function ActivityLayer({ resources, zoom, panX, panY, selection }, ref) {
    return (
      <div
        ref={ref}
        className="absolute inset-0"
        style={{
          zIndex: 7,
          pointerEvents: "none",
          transform: `translate(${panX}px, ${panY}px)`,
          transformOrigin: "0 0",
          willChange: "transform",
        }}
      >
        {resources.map((resource) => {
          if (resource.posX == null || resource.posY == null) return null;
          const { w, h } = getResourceDims(resource);
          const isSelected =
            selection?.kind === "resource" && selection.id === resource.id;
          return (
            <ActivityToken
              key={resource.id}
              resource={resource}
              zoom={zoom}
              w={w}
              h={h}
              isSelected={isSelected}
            />
          );
        })}
      </div>
    );
  },
);

/** The lines of a name (fitName), cut where not even the smallest size fits. */
function TokenName({ text }: { text: NameText }) {
  return (
    <p
      className="max-w-full overflow-x-clip font-display font-semibold text-[var(--color-on-surface)] leading-none text-center whitespace-nowrap"
      style={{ fontSize: text.size, maxWidth: text.cutTo }}
      data-token-name
    >
      {text.lines.map((line, i) => (
        <span key={i} className={cn("block", text.cutTo !== undefined && "truncate")}>
          {line}{" "}
        </span>
      ))}
    </p>
  );
}

function ActivityToken({
  resource,
  zoom,
  w,
  h,
  isSelected,
}: {
  resource: Resource;
  zoom: number;
  w: number;
  h: number;
  isSelected: boolean;
}) {
  const colors = STATUS_COLORS[resource.floorStatus ?? "free"];
  const isRound = resource.floorShape === "round";
  const wPx = w * zoom;
  const hPx = h * zoom;
  const pxPerUnit = zoom;
  const fontSize = Math.max(9, Math.min(wPx, hPx) * 0.16);
  const dotSize = Math.max(4, fontSize * 0.55);
  const iconSize = Math.max(12, Math.min(wPx, hPx) * 0.26);
  // As at a table. The icon goes where the name needs its room.
  const box = { wPx, hPx, round: isRound };
  const alone = fitName(resource.name, box, fontSize);
  const beside = fitName(resource.name, box, fontSize, iconSize + 2);
  const showIcon = beside.size > alone.size * 0.8;

  return (
    <div
      data-resource-id={resource.id}
      style={{
        position: "absolute",
        left: resource.posX! * pxPerUnit,
        top: resource.posY! * pxPerUnit,
        width: wPx,
        height: hPx,
        zIndex: isSelected ? 10 : 2,
        transform: `rotate(${resource.rotation ?? 0}deg)`,
        transformOrigin: "center",
        touchAction: "none",
        pointerEvents: "none",
      }}
    >
      <div
        className={cn(
          "w-full h-full border-2 border-dashed flex flex-col items-center justify-center relative select-none gap-0.5",
          isRound ? "rounded-full" : "rounded-md",
        )}
        style={{
          backgroundColor: colors.bg,
          borderColor: isSelected ? "var(--color-primary)" : colors.border,
          boxShadow: isSelected
            ? "0 0 0 2px var(--color-primary)"
            : undefined,
        }}
      >
        {showIcon && <Gamepad2 className="flex-shrink-0" style={{ width: iconSize, height: iconSize, color: colors.border }} />}
        <TokenName text={showIcon ? beside : alone} />
        <span
          className={cn("absolute top-1 right-1 rounded-full", colors.dot)}
          style={{ width: dotSize, height: dotSize }}
        />
      </div>
    </div>
  );
}

// ── Draft polyline preview while drawing ──────────────────────────────

export function DraftPolylineLayer({
  draft,
  cursor,
  type,
  zoom,
}: {
  draft: { x: number; y: number }[];
  cursor: { x: number; y: number } | null;
  type: "wall" | "divider" | "area";
  zoom: number;
}) {
  if (draft.length === 0) return null;
  const visible = cursor ? [...draft, cursor] : draft;
  const isArea = type === "area";
  const isWall = type === "wall";
  return (
    <svg className="absolute inset-0 pointer-events-none overflow-visible" style={{ zIndex: 7 }}>
      {isArea && draft.length >= 2 && cursor && (
        <polygon
          points={[...draft, cursor].map((p) => `${p.x},${p.y}`).join(" ")}
          fill="var(--color-primary)"
          fillOpacity={0.08}
        />
      )}
      <polyline
        points={visible.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="none"
        stroke="var(--color-primary)"
        strokeOpacity={0.7}
        strokeWidth={(isWall ? 0.6 : 0.4) / Math.max(zoom * 0.2, 0.5)}
        strokeDasharray={isArea ? `${0.8 / zoom} ${0.5 / zoom}` : isWall ? undefined : `${0.8 / zoom} ${0.5 / zoom}`}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {visible.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={(i === 0 ? 0.7 : 0.5) / zoom + 0.25}
          fill="var(--color-primary)"
          fillOpacity={i === 0 ? 1 : 0.6}
        />
      ))}
      {/* Length label for last segment (in meters) */}
      {visible.length >= 2 && (() => {
        const a = visible[visible.length - 2];
        const b = visible[visible.length - 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const cx = (a.x + b.x) / 2;
        const cy = (a.y + b.y) / 2;
        const text = formatMeters(len);
        return (
          <g>
            <rect x={cx - 3.6} y={cy - 1.3} width={7.2} height={2.6} rx={0.4}
              fill="var(--color-primary)" opacity={0.95}
            />
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle"
              fontSize={1.5} fontWeight={700} fill="white"
            >
              {text}
            </text>
          </g>
        );
      })()}
    </svg>
  );
}

// ── Selected-element bounding box (visual hint for area shapes) ───────
export function SelectionRectLayer({
  bounds,
  zoom,
}: {
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  zoom: number;
}) {
  if (!bounds) return null;
  return (
    <svg className="absolute inset-0 pointer-events-none overflow-visible" style={{ zIndex: 9 }}>
      <rect
        x={bounds.minX - 0.5}
        y={bounds.minY - 0.5}
        width={bounds.maxX - bounds.minX + 1}
        height={bounds.maxY - bounds.minY + 1}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth={0.2 / zoom}
        strokeDasharray={`${0.8 / zoom} ${0.5 / zoom}`}
        opacity={0.6}
      />
    </svg>
  );
}

export { pointsBounds };
