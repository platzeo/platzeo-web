/**
 * S3FL-03: the floor plan label size is in plan units, 1 to 4.5, as the plan
 * draws it. The validator took 4 to 72, so the default 2.6 could not be saved
 * explicitly. A value stored under the old range is held to the new one on
 * save, so no floor plan becomes unsavable.
 */
import { describe, expect, it } from "vitest";
import { restaurantUpdateSchema } from "@/lib/validations";

const label = (fontSize: unknown) => ({
  floorPlanElements: [{ id: "l1", type: "label", x: 10, y: 10, text: "Theke", fontSize }],
});

function savedSize(fontSize: unknown): unknown {
  const parsed = restaurantUpdateSchema.safeParse(label(fontSize));
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  return (parsed.data!.floorPlanElements![0] as { fontSize?: number }).fontSize;
}

describe("the label size of a floor plan", () => {
  it("takes the sizes the plan draws", () => {
    expect(savedSize(1)).toBe(1);
    expect(savedSize(2.6)).toBe(2.6);
    expect(savedSize(4.5)).toBe(4.5);
  });

  it("holds a size stored under the old range to the plan's, so the plan still saves", () => {
    expect(savedSize(12)).toBe(4.5);
    expect(savedSize(72)).toBe(4.5);
    expect(savedSize(0.5)).toBe(1);
  });

  it("stays optional and refuses what is no number", () => {
    expect(savedSize(undefined)).toBeUndefined();
    expect(restaurantUpdateSchema.safeParse(label("gross")).success).toBe(false);
  });
});
