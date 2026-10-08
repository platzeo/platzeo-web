import { describe, expect, it } from "vitest";
import {
  resourceCategorySchema,
  resourceCategoryUpdateSchema,
  resourceOpeningHoursUpdateSchema,
  resourceSchema,
  resourceUpdateSchema,
} from "@/lib/validations";

describe("updating an activity or a category", () => {
  it("fills in nothing that the request does not name", () => {
    // Moving an activity on the floor plan used to come back with
    // description "" and wipe the text.
    expect(resourceUpdateSchema.parse({ posX: 3 })).toEqual({ posX: 3 });
    expect(resourceUpdateSchema.parse({})).toEqual({});
    expect(resourceCategoryUpdateSchema.parse({ name: "Billard" })).toEqual({ name: "Billard" });
    expect(resourceCategoryUpdateSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });

  it("still takes an empty description and no icon when they are sent", () => {
    expect(resourceUpdateSchema.parse({ description: "" })).toEqual({ description: "" });
    expect(resourceCategoryUpdateSchema.parse({ description: "", icon: null })).toEqual({
      description: "",
      icon: null,
    });
  });
});

describe("creating an activity or a category", () => {
  it("keeps the defaults", () => {
    expect(resourceSchema.parse({ name: "Kegelbahn" })).toEqual({ name: "Kegelbahn", description: "" });
    expect(resourceCategorySchema.parse({ name: "Sport", slug: "sport" })).toEqual({
      name: "Sport",
      slug: "sport",
      description: "",
      icon: "Gamepad2",
    });
  });

  it("writes its messages in German", () => {
    const failed = resourceSchema.safeParse({ name: "Kegelbahn", minDurationMinutes: 120, maxDurationMinutes: 60 });
    expect(failed.success).toBe(false);
    expect(failed.error?.issues[0].message).toBe("Die längste Dauer darf nicht kürzer sein als die kürzeste");
    expect(failed.error?.issues[0].path).toEqual(["maxDurationMinutes"]);
  });
});

describe("opening hours of an activity", () => {
  const parse = (startTime: string, endTime: string) =>
    resourceOpeningHoursUpdateSchema.safeParse({ hours: [{ dayOfWeek: 4, startTime, endTime }] });

  it("takes the times as the database returns them and drops the seconds", () => {
    const parsed = parse("17:00:00", "25:00");
    expect(parsed.success).toBe(true);
    expect(parsed.data?.hours[0]).toEqual({ dayOfWeek: 4, startTime: "17:00", endTime: "25:00" });
  });

  it("refuses what is no time", () => {
    expect(parse("24:00", "25:00").success).toBe(false);
    expect(parse("17:00", "48:00").success).toBe(false);
    expect(parse("17:60", "22:00").success).toBe(false);
    expect(parse("5pm", "22:00").success).toBe(false);
  });
});
