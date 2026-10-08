import { describe, expect, it } from "vitest";
import { formatChangeValue } from "@/lib/events/labels";
import { planName } from "@/lib/billing/plans";

describe("plan names in the activity log", () => {
  it('calls the plan id "kette" what the customer knows it as (BU-013)', () => {
    expect(formatChangeValue("plan", "kette")).toBe(planName("kette"));
    expect(formatChangeValue("plan", "kette")).toBe("Max");
    expect(formatChangeValue("plan", "starter")).toBe("Starter");
    expect(formatChangeValue("plan", "pro")).toBe("Pro");
  });
});
