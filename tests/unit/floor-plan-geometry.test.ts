/**
 * Geometry behind the floor plan's touch handling and its automatic fit:
 * which table a finger meant, what a two-finger pinch does to the view, how
 * the plan is fitted into the canvas, and how large a label counts.
 */
import { describe, expect, it } from "vitest";
import {
  contentBounds,
  fitViewport,
  hitTestElement,
  labelHalfSize,
  nearestRect,
  pinchViewport,
} from "@/components/admin/floor-plan/geometry";
import { toolHint } from "@/components/admin/floor-plan/hints";
import type { FloorPlanElement, Table } from "@/lib/types";

const rect = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h });

describe("nearestRect (a finger next to a small table)", () => {
  // Two small tables side by side, as T1 and T2 at fit zoom on a phone.
  const t1 = rect("t1", 8, 10, 7, 5);
  const t2 = rect("t2", 19, 10, 7, 5);

  it("takes a tap just outside a table for that table", () => {
    // 2 units above T1; with a 12 unit target every table reaches that far.
    expect(nearestRect({ x: 11, y: 8 }, [t1, t2], 12)?.id).toBe("t1");
  });

  it("picks the nearer of two tables that are both within reach", () => {
    // Between the two, closer to T2.
    expect(nearestRect({ x: 17.5, y: 12 }, [t1, t2], 12)?.id).toBe("t2");
    expect(nearestRect({ x: 16, y: 12 }, [t1, t2], 12)?.id).toBe("t1");
  });

  it("gives nothing for a tap far from every table", () => {
    expect(nearestRect({ x: 60, y: 60 }, [t1, t2], 12)).toBeNull();
  });

  it("does not grow a table that is already larger than the target", () => {
    const large = rect("n1", 8, 68, 16, 8);
    expect(nearestRect({ x: 26, y: 72 }, [large], 6)).toBeNull();
    expect(nearestRect({ x: 20, y: 72 }, [large], 6)?.id).toBe("n1");
  });
});

describe("pinchViewport", () => {
  const base = { zoom: 4, panX: 100, panY: 50 };
  const mid = { x: 300, y: 200 };

  it("zooms by the ratio of the finger distances", () => {
    expect(pinchViewport(base, mid, 100, mid, 200, 0.5, 80).zoom).toBe(8);
    expect(pinchViewport(base, mid, 100, mid, 50, 0.5, 80).zoom).toBe(2);
  });

  it("keeps the point between the fingers where it is", () => {
    const worldX = (mid.x - base.panX) / base.zoom;
    const worldY = (mid.y - base.panY) / base.zoom;
    const next = pinchViewport(base, mid, 100, mid, 250, 0.5, 80);
    expect(worldX * next.zoom + next.panX).toBeCloseTo(mid.x);
    expect(worldY * next.zoom + next.panY).toBeCloseTo(mid.y);
  });

  it("follows two fingers that move together without changing the zoom", () => {
    const next = pinchViewport(base, mid, 100, { x: 340, y: 170 }, 100, 0.5, 80);
    expect(next).toEqual({ zoom: 4, panX: 140, panY: 20 });
  });

  it("stops at the zoom limits", () => {
    expect(pinchViewport(base, mid, 100, mid, 10_000, 0.5, 80).zoom).toBe(80);
    expect(pinchViewport(base, mid, 100, mid, 1, 0.5, 80).zoom).toBe(0.5);
  });
});

describe("fitViewport", () => {
  const bounds = { minX: 4, minY: 4, maxX: 96, maxY: 98 };

  it("fits the plan into a wide canvas by its height and centres it", () => {
    const v = fitViewport(bounds, 1136, 600, 18, 0.5, 80);
    expect(v.zoom).toBeCloseTo((600 - 36) / 94);
    // Centre of the plan in the centre of the canvas.
    expect(50 * v.zoom + v.panX).toBeCloseTo(568);
    expect(51 * v.zoom + v.panY).toBeCloseTo(300);
  });

  it("fits a phone by its width, with a fixed margin instead of a share", () => {
    const v = fitViewport(bounds, 358, 480, 18, 0.5, 80);
    expect(v.zoom).toBeCloseTo((358 - 36) / 92);
    // Larger than the 8 % per side the fit used before (0.84 × 358 / 92).
    expect(v.zoom).toBeGreaterThan((358 * 0.84) / 92);
  });
});

describe("labels", () => {
  const label = (text: string, fontSize?: number): Extract<FloorPlanElement, { type: "label" }> => ({
    id: "l1",
    type: "label",
    x: 40,
    y: 34,
    text,
    ...(fontSize ? { fontSize } : {}),
  });

  it("counts a label as large as its text is drawn", () => {
    expect(labelHalfSize(label("Theke")).h).toBeCloseTo(1.56);
    expect(labelHalfSize(label("Theke", 12)).h).toBeCloseTo(7.2);
    expect(labelHalfSize(label("Mainufer →")).w).toBeGreaterThan(labelHalfSize(label("Theke")).w);
  });

  it("takes the label's size into the bounds of the plan", () => {
    const b = contentBounds([], [label("Theke")], () => ({ w: 0, h: 0 }));
    expect(b!.minY).toBeCloseTo(34 - 1.56);
    expect(b!.maxY).toBeCloseTo(34 + 1.56);
  });

  it("is hit anywhere on its text, not only at its centre", () => {
    const l = label("Mainufer →");
    expect(hitTestElement({ x: 40 + 6, y: 34 }, [l], 0.5)).toEqual({ kind: "element", id: "l1" });
    expect(hitTestElement({ x: 40, y: 34 + 5 }, [l], 0.5)).toBeNull();
  });

  it("counts placed activities into the bounds", () => {
    const table = { id: "t", posX: 10, posY: 10 } as Table;
    const b = contentBounds([table], [], () => ({ w: 10, h: 7 }), [{ x: 60, y: 40, w: 12, h: 8 }]);
    expect(b).toEqual({ minX: 10, minY: 10, maxX: 72, maxY: 48 });
  });
});

describe("toolHint", () => {
  it("names clicks and keys for a mouse", () => {
    expect(toolHint("wall", "wall", 2, false)).toBe(
      "Wand: weiter klicken · Doppelklick, Enter oder Rechtsklick beendet · Shift = 0/45/90° · Esc bricht ab",
    );
  });

  it("names taps and the buttons for a finger, and no key", () => {
    for (const tool of ["wall", "divider", "area"] as const) {
      for (const points of [0, 1, 3]) {
        const hint = toolHint(tool, tool, points, true)!;
        expect(hint).not.toMatch(/klick|Enter|Shift|Esc|Rechts/i);
        expect(hint).toMatch(/[Tt]ipp/);
      }
    }
    expect(toolHint("wall", "wall", 2, true)).toContain("„Fertig“");
    expect(toolHint("door", null, 0, true)).toBe("Tür: Tippen Sie auf die Stelle, an der sie stehen soll.");
  });

  it("says nothing for the selection and the pan tool", () => {
    expect(toolHint("select", null, 0, false)).toBeNull();
    expect(toolHint("pan", null, 0, true)).toBeNull();
  });
});
