/**
 * What is written on a table of the floor plan at the size it is drawn
 * (VO-05): the name and the minutes of the timer must both stay readable,
 * at the fit zoom of a tablet (59 %), of a phone (43 %) and below.
 */
import { describe, expect, it } from "vitest";
import { fitName, nameWidth, tokenTextLayout } from "@/components/admin/floor-plan/token-layout";

// Tables of the demo plan in world units, and the zooms the plan opens at.
const SM = { w: 7, h: 5 };
const MD = { w: 10, h: 7 };
const ZOOM = { desktop: 5.69, tabletLandscape: 4.72, tabletPortrait: 5.2, phone: 3.45 };

const layout = (
  dims: { w: number; h: number },
  zoom: number,
  timer: "none" | "running" | "overtime",
  sub: string,
  round = false,
) => tokenTextLayout({ wPx: dims.w * zoom, hPx: dims.h * zoom, round, subLength: sub.length, timer });

describe("a table with an overtime badge", () => {
  it("keeps name, minutes and ring inside while the table has room for them", () => {
    // T3 on a tablet: 47 x 33 px.
    expect(layout(MD, ZOOM.tabletLandscape, "overtime", "+74′")).toMatchObject({ sub: "inside", ring: true });
    expect(layout(MD, 8, "overtime", "+117′")).toMatchObject({ sub: "inside", ring: true });
  });

  it("gives up the ring before the minutes leave the table", () => {
    // T3 on a phone (35 x 24 px), T1 on a desktop (40 x 28 px).
    expect(layout(MD, ZOOM.phone, "overtime", "+74′")).toMatchObject({ sub: "inside", ring: false, gap: 1 });
    expect(layout(SM, ZOOM.desktop, "overtime", "+117′")).toMatchObject({ sub: "inside", ring: false });
  });

  it("puts the minutes below a table that has room for its name only", () => {
    // T1 on a tablet at 59 %: 33 x 24 px, where "+74′" used to cover "T1".
    expect(layout(SM, ZOOM.tabletLandscape, "overtime", "+117′")).toMatchObject({ sub: "below", ring: true });
    // T1 on a phone: 24 x 17 px. The ring would cross the name.
    expect(layout(SM, ZOOM.phone, "overtime", "+74′")).toMatchObject({ sub: "below", ring: false });
  });

  it("never stacks more inside than the table is high", () => {
    for (let zoom = 0.5; zoom <= 20; zoom += 0.25) {
      for (const dims of [SM, MD]) {
        const t = layout(dims, zoom, "overtime", "+117′");
        if (t.sub !== "inside") continue;
        const border = 2;
        const pad = t.ring ? border + 1 + t.ringWidth : border;
        expect(t.nameSize + t.gap + t.subSize).toBeLessThanOrEqual(dims.h * zoom - 2 * pad + 1e-9);
      }
    }
  });

  it("drops the minutes when the table is under 10 px, and keeps the name", () => {
    const t = layout(SM, 1.8, "overtime", "+74′");
    expect(t.sub).toBe("none");
    expect(t.nameSize).toBe(9);
  });

  it("writes the minutes of an overdue party at least as large as the name", () => {
    expect(layout(SM, ZOOM.phone, "overtime", "+74′").subSize).toBe(10);
    const large = layout(MD, 12, "overtime", "+74′");
    expect(large.subSize).toBe(large.nameSize);
    expect(layout(MD, 12, "running", "25′").subSize).toBeLessThan(large.nameSize);
  });
});

describe("a table without a timer", () => {
  it("shows its seats under the name where both fit", () => {
    expect(layout(MD, ZOOM.tabletLandscape, "none", "2–4P").sub).toBe("inside");
    expect(layout(SM, ZOOM.tabletLandscape, "none", "1–2P").sub).toBe("inside");
  });

  it("leaves the seats out on a table that only holds its name", () => {
    expect(layout(SM, ZOOM.phone, "none", "1–2P").sub).toBe("none");
  });

  it("leaves them out on a round table whose circle cuts the second line", () => {
    // W1: 5 units across. 24 px on a tablet, 40 px at 100 %.
    expect(layout({ w: 5, h: 5 }, ZOOM.tabletLandscape, "none", "1–2P", true).sub).toBe("none");
    expect(layout({ w: 5, h: 5 }, 8, "none", "1–2P", true).sub).toBe("inside");
    // The same box as a rectangle has the corners for it.
    expect(layout({ w: 5, h: 5 }, ZOOM.tabletLandscape, "none", "1–2P").sub).toBe("inside");
  });

  it("has no ring", () => {
    expect(layout(MD, 8, "none", "2–4P").ring).toBe(false);
  });
});

describe("a long name", () => {
  it("shrinks on a round table instead of running over its edge", () => {
    const t = fitName("Stammtisch", { wPx: 60, hPx: 60, round: true }, 11);
    expect(t.lines).toEqual(["Stammtisch"]);
    expect(t.size).toBeLessThan(11);
    expect(nameWidth("Stammtisch") * t.size).toBeLessThan(54);
  });

  it("breaks between its words where that keeps it larger, and never loses one", () => {
    expect(fitName("Runder Tisch am Fenster", { wPx: 90, hPx: 60, round: false }, 12).lines.length).toBeGreaterThan(1);
    expect(fitName("Garten-Lounge", { wPx: 60, hPx: 50, round: false }, 11).lines).toEqual(["Garten-", "Lounge"]);
    for (const lines of [fitName("Runder Tisch am Fenster", { wPx: 90, hPx: 60, round: false }, 12).lines]) {
      expect(lines.join(" ")).toBe("Runder Tisch am Fenster");
    }
  });

  it("is cut inside the circle where not even the smallest size fits", () => {
    const { cutTo } = fitName("Stammtisch", { wPx: 28, hPx: 28, round: true }, 9);
    expect(cutTo).toBeGreaterThan(15);
    expect(cutTo).toBeLessThan(22);
  });

  it("leaves a short one as it was", () => {
    expect(fitName("T3", { wPx: 47, hPx: 33, round: false }, 9)).toEqual({ lines: ["T3"], size: 9 });
  });
});
