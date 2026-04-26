import type { FloorPlanElement } from "./types";

/**
 * Normalise a floor-plan element loaded from the API.
 * The store used to write `{ type, x1, y1, x2, y2, label? }` line records;
 * the new editor uses polylines, doors, labels-by-point, and area shapes.
 * Anything already in the new shape is returned untouched.
 */
type RawElement = Record<string, unknown> & { id?: unknown; type?: unknown };

function isObj(v: unknown): v is RawElement {
  return !!v && typeof v === "object";
}

function num(v: unknown): number | null {
  return typeof v === "number" ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function migrateFloorPlanElement(raw: unknown): FloorPlanElement | null {
  if (!isObj(raw) || !raw.id || !raw.type) return null;

  // Already new-shape: pass through after coarse type check.
  if ("points" in raw && Array.isArray(raw.points)) return raw as unknown as FloorPlanElement;
  if (raw.type === "door" && typeof raw.width === "number") return raw as unknown as FloorPlanElement;
  if (raw.type === "areaShape") return raw as unknown as FloorPlanElement;
  if (raw.type === "label" && typeof raw.text === "string" && typeof raw.x === "number") {
    return raw as unknown as FloorPlanElement;
  }

  // Legacy line-anchored: { type, x1, y1, x2, y2, label? }
  const x1 = num(raw.x1);
  const y1 = num(raw.y1);
  const x2 = num(raw.x2);
  const y2 = num(raw.y2);
  const label = str(raw.label);
  const id = String(raw.id);
  if (x1 != null && y1 != null && x2 != null && y2 != null) {
    if (raw.type === "wall") {
      return { id, type: "wall", points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] };
    }
    if (raw.type === "divider") {
      return { id, type: "divider", points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] };
    }
    if (raw.type === "label") {
      return { id, type: "label", x: (x1 + x2) / 2, y: (y1 + y2) / 2, text: label ?? "" };
    }
  }

  return null;
}

export function migrateFloorPlanElements(raw: unknown[] | null | undefined): FloorPlanElement[] {
  if (!Array.isArray(raw)) return [];
  const out: FloorPlanElement[] = [];
  for (const r of raw) {
    const m = migrateFloorPlanElement(r);
    if (m) out.push(m);
  }
  return out;
}
