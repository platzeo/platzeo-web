import type { FloorPlanElement, FloorPoint } from "@/lib/types";

export type Tool =
  | "select"
  | "pan"
  | "wall"
  | "divider"
  | "door"
  | "area"
  | "label"
  | "eraser";

export type Selection =
  | { kind: "table"; id: string }
  | { kind: "resource"; id: string }
  | { kind: "element"; id: string }
  | { kind: "vertex"; elementId: string; index: number }
  | null;

export type Viewport = {
  zoom: number;
  panX: number;
  panY: number;
};

export type WorldPoint = FloorPoint;

export type CanvasSize = { w: number; h: number };

export type ContextMenuState = {
  clientX: number;
  clientY: number;
  worldX: number;
  worldY: number;
  target:
    | { kind: "table"; id: string }
    | { kind: "resource"; id: string }
    | { kind: "element"; id: string }
    | { kind: "vertex"; elementId: string; index: number }
    | { kind: "empty" };
} | null;

// Drawing in-progress polyline (wall / divider / area)
export type DraftPolyline = {
  type: "wall" | "divider" | "area";
  points: WorldPoint[];
} | null;

export type Hint = string | null;

// Internal zoom is "css pixels per world unit". 1 world unit ≈ 15 cm
// (see WORLD_UNIT_METERS) so internal zoom = 8 means 8 px ≈ 15 cm — that's
// roughly the natural "look around the room" view, so we treat it as 100 %.
// All toolbar percentages are derived from this baseline.
export const BASELINE_ZOOM = 8;

// Internal absolute zoom limits (≈ 6 % to 1000 % displayed).
export const MIN_ZOOM = BASELINE_ZOOM * 0.06;
export const MAX_ZOOM = BASELINE_ZOOM * 10;

// Multiplicative step per wheel tick / button press. 1.25 = 25 % per click,
// matching Figma / Photoshop muscle memory. Linear addition felt sluggish
// at high zooms (one tick was <2 % of the value).
export const ZOOM_RATIO = 1.25;

export function zoomToDisplayPercent(zoom: number): number {
  return Math.round((zoom / BASELINE_ZOOM) * 100);
}

export const DEFAULT_GRID_STEP = 2;

// One world unit ≈ 15 cm. Anchored against existing table sizes so the
// preset md rect (10×7 units) reads as 1.50 × 1.05 m, which is a realistic
// 4-cover dining table.
export const WORLD_UNIT_METERS = 0.15;

/** Format a length in world units as a metric string. */
export function formatMeters(units: number, decimals = 2): string {
  const m = units * WORLD_UNIT_METERS;
  if (Math.abs(m) < 1) return `${(m * 100).toFixed(0)} cm`;
  return `${m.toFixed(decimals)} m`;
}

/** Format an X/Y coordinate in world units as metres (always with 'm'). */
export function formatCoord(units: number): string {
  return `${(units * WORLD_UNIT_METERS).toFixed(2)} m`;
}

// Palette used to auto-pick area colors.
export const AREA_COLOR_PALETTE = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
] as const;

export function pickAreaColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const idx = Math.abs(h) % AREA_COLOR_PALETTE.length;
  return AREA_COLOR_PALETTE[idx];
}

export type AnyElement = FloorPlanElement;
