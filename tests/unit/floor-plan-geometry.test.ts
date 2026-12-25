/**
 * Geometry behind the floor plan's touch handling and its automatic fit:
 * which table a finger meant, what a two-finger pinch does to the view, how
 * the plan is fitted into the canvas, and how large a label counts.
 */
import { describe, expect, it } from "vitest";
import {
  contentBounds,
  fitViewport,
  footprintBounds,
  hitTestElement,
  insideFootprint,
  labelClearOf,
  labelFontSize,
  labelHalfSize,
  MAX_LABEL_FONT_SIZE,
  pinchViewport,
  thumbViewport,
  pointBelow,
  touchTarget,
} from "@/components/admin/floor-plan/geometry";
import { toolHint } from "@/components/admin/floor-plan/hints";
import type { FloorPlanElement, Table } from "@/lib/types";

const rect = (id: string, x: number, y: number, w: number, h: number, rotation = 0) => ({ id, x, y, w, h, rotation });

describe("touchTarget (a finger next to a small table)", () => {
  // Two small tables side by side, as T1 and T2 at fit zoom on a phone,
  // where 44 px are about 12 units.
  const t1 = rect("t1", 8, 10, 7, 5);
  const t2 = rect("t2", 19, 10, 7, 5);
  const idAt = (x: number, y: number, list: ReturnType<typeof rect>[], minSize: number, reach = 0) =>
    touchTarget({ x, y }, list, minSize, reach)?.target.id ?? null;

  it("takes a tap just outside a table for that table", () => {
    // 2 units above T1; a 12 unit target reaches 3.5 units beyond its 5.
    expect(touchTarget({ x: 11, y: 8 }, [t1, t2], 12, 0)).toEqual({ target: t1, distance: 2 });
    expect(idAt(11, 6.4, [t1, t2], 12)).toBeNull();
  });

  it("makes every small table a target of the full size, on all four sides", () => {
    // T1 is 7 x 5 around (11.5, 12.5): 12 x 12 reaches 6 from the centre.
    for (const [x, y] of [[5.6, 12.5], [11.5, 6.6], [11.5, 18.4], [5.6, 6.6], [5.6, 18.4]]) {
      expect(idAt(x, y, [t1], 12)).toBe("t1");
    }
    expect(idAt(5.4, 12.5, [t1], 12)).toBeNull();
    expect(idAt(11.5, 18.6, [t1], 12)).toBeNull();
  });

  it("shares the room between two neighbours: the nearer one wins, no strip is dead", () => {
    // T1 ends at 15, T2 starts at 19.
    for (let x = 15.1; x < 19; x += 0.2) {
      expect(idAt(x, 12, [t1, t2], 12)).toBe(x < 17 ? "t1" : "t2");
    }
  });

  it("goes by the nearest edge, not the nearest centre", () => {
    // A long table and a small one 2 units to its right. Just beside the
    // long one its edge is nearer, although the small one's centre is.
    const long = rect("n1", 8, 68, 16, 8);
    const small = rect("s", 26, 70, 5, 5);
    expect(idAt(24.6, 72.5, [long, small], 12, 3)).toBe("n1");
    expect(idAt(25.4, 72.5, [long, small], 12, 3)).toBe("s");
  });

  it("gives nothing for a tap far from every table", () => {
    expect(idAt(60, 60, [t1, t2], 12)).toBeNull();
  });

  it("grows a table that is larger than the target only by the finger's reach", () => {
    const large = rect("n1", 8, 68, 16, 8);
    expect(idAt(26, 72, [large], 6)).toBeNull();
    expect(idAt(20, 72, [large], 6)).toBe("n1");
    expect(idAt(26, 72, [large], 6, 3)).toBe("n1");
    expect(idAt(27.5, 72, [large], 6, 3)).toBeNull();
  });

  it("takes the upper one of two tables that lie on each other", () => {
    const below = rect("below", 10, 10, 10, 7);
    const above = rect("above", 14, 12, 10, 7);
    expect(idAt(16, 14, [below, above], 12)).toBe("above");
    expect(idAt(16, 14, [above, below], 12)).toBe("below");
    // On one of them and merely near the other: the one it is on.
    expect(idAt(11, 11, [below, above], 12)).toBe("below");
  });
});

describe("a table turned on the plan", () => {
  // W4 of the demo plan: 10 x 7 at (72, 25), turned by 90°. Drawn it is
  // 7 wide and 10 high around the same centre (77, 28.5).
  const w4 = rect("w4", 72, 25, 10, 7, 90);

  it("is hit where it is drawn, not where it stood before the turn", () => {
    expect(insideFootprint({ x: 77, y: 24 }, w4)).toBe(true);
    expect(insideFootprint({ x: 77, y: 33.4 }, w4)).toBe(true);
    expect(insideFootprint({ x: 72.5, y: 28.5 }, w4)).toBe(false);
    expect(insideFootprint({ x: 81.5, y: 28.5 }, w4)).toBe(false);
    // The edges themselves count.
    expect(insideFootprint({ x: 73.5, y: 23.5 }, w4)).toBe(true);
  });

  it("is a finger target along its turned sides", () => {
    // 12 units across the 7 it is wide now: 2.5 beyond each long side.
    expect(touchTarget({ x: 71.5, y: 28.5 }, [w4], 12, 0)?.distance).toBeCloseTo(2);
    expect(touchTarget({ x: 70.5, y: 28.5 }, [w4], 12, 0)).toBeNull();
    // Nothing beyond its ends, which are 10 apart.
    expect(touchTarget({ x: 77, y: 22 }, [w4], 9, 0)).toBeNull();
  });

  it("has the bounds of what is drawn", () => {
    const b = footprintBounds(w4);
    expect(b.minX).toBeCloseTo(73.5);
    expect(b.maxX).toBeCloseTo(80.5);
    expect(b.minY).toBeCloseTo(23.5);
    expect(b.maxY).toBeCloseTo(33.5);
    expect(footprintBounds(rect("t", 8, 10, 7, 5))).toEqual({ minX: 8, minY: 10, maxX: 15, maxY: 15 });
  });

  it("counts into the bounds of the plan as it is drawn", () => {
    const table = { id: "w4", posX: 72, posY: 25, rotation: 90 } as Table;
    const b = contentBounds([table], [], () => ({ w: 10, h: 7 }))!;
    expect(b.minY).toBeCloseTo(23.5);
    expect(b.maxX).toBeCloseTo(80.5);
  });
});

describe("a line of text below a table (the minutes of its timer)", () => {
  // T3 and T4 of the demo plan stand 5 units apart, one below the other;
  // T1 has 13 units to the next table below it.
  const t1 = rect("t1", 8, 10, 7, 5);
  const t3 = rect("t3", 31, 10, 10, 7);
  const t4 = rect("t4", 31, 22, 10, 7);
  const t5 = rect("t5", 8, 28, 14, 7);

  it("has its centre under the middle of the table, turned with it", () => {
    expect(pointBelow(t3, 3)).toEqual({ x: 36, y: 20 });
    // Turned by 90° the lower side points to the left.
    const turned = pointBelow({ ...t3, rotation: 90 }, 3);
    expect(turned.x).toBeCloseTo(36 - 6.5);
    expect(turned.y).toBeCloseTo(13.5);
  });

  it("has room where the next table is far enough", () => {
    expect(labelClearOf(pointBelow(t1, 3.6), 6.4, 2.1, 0, [t3, t4, t5], 2.1)).toBe(true);
  });

  it("has none where the next table or its chairs are in the way", () => {
    // Half the label and the margin for the chairs reach T4, 5 units below.
    expect(labelClearOf(pointBelow(t3, 3.6), 6.4, 2.1, 0, [t1, t4, t5], 2.1)).toBe(false);
    // Without chairs to keep clear of, and close under T3, it fits.
    expect(labelClearOf(pointBelow(t3, 1.5), 6.4, 2.1, 0, [t1, t4, t5], 0.4)).toBe(true);
  });

  it("counts a turned label by the side it shows to the other table", () => {
    // 6.4 long and 2.1 high, 2 units left of T4's edge: lying it reaches
    // T4, standing (turned with its table) it does not.
    const centre = { x: 29, y: 25.5 };
    expect(labelClearOf(centre, 6.4, 2.1, 0, [t4], 0)).toBe(false);
    expect(labelClearOf(centre, 6.4, 2.1, 90, [t4], 0)).toBe(true);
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
    expect(labelHalfSize(label("Theke", 4)).h).toBeCloseTo(2.4);
    expect(labelHalfSize(label("Mainufer →")).w).toBeGreaterThan(labelHalfSize(label("Theke")).w);
  });

  it("draws a stored size that reads like pixels at the plan's largest size (AOF-07)", () => {
    // The API takes 4 to 72; a table is 7 to 18 units wide.
    expect(labelFontSize(label("Theke", 12))).toBe(MAX_LABEL_FONT_SIZE);
    expect(labelFontSize(label("Theke", 72))).toBe(MAX_LABEL_FONT_SIZE);
    expect(labelHalfSize(label("Theke", 12)).h).toBeCloseTo(MAX_LABEL_FONT_SIZE * 0.6);
    expect(labelFontSize(label("Theke", 3))).toBe(3);
    expect(labelFontSize(label("Theke"))).toBe(2.6);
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

describe("thumbViewport", () => {
  const bounds = { minX: 4, minY: 4, maxX: 96, maxY: 54 };

  it("makes the smallest table 44 px and begins at the left where the plan is wider than the phone", () => {
    const v = thumbViewport(bounds, 5, 390, 620, 18, 0.5, 80);
    expect(v.zoom * 5).toBeCloseTo(44);
    expect(v.panX + bounds.minX * v.zoom).toBeCloseTo(18);
    // It fits in height, so it stands in the middle.
    expect(v.panY + ((bounds.minY + bounds.maxY) / 2) * v.zoom).toBeCloseTo(310);
  });

  it("shows the whole plan where its tables are large enough, and stops at three times that", () => {
    expect(thumbViewport(bounds, 40, 390, 620, 18, 0.5, 80)).toEqual(fitViewport(bounds, 390, 620, 18, 0.5, 80));
    expect(thumbViewport(bounds, 0.5, 390, 620, 18, 0.5, 80).zoom).toBeCloseTo(3 * fitViewport(bounds, 390, 620, 18, 0.5, 80).zoom);
  });
});
