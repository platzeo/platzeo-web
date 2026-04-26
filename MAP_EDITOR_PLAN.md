# Map Editor — Overhaul Plan

Scope: rebuild the floor‑plan editor in [components/admin/floor-plan.tsx](components/admin/floor-plan.tsx) into a real CAD‑lite tool. The current file is ~1340 lines and conflates rendering, input, and toolbar UI; selection/drag state is spread across refs and `useState`; walls are 2‑click line primitives with no editing handles; areas are a tab filter only; the canvas has a fixed 5:3 aspect; the toolbar is a single flex row that overflows.

The plan below is grouped into eight workstreams. Each lists the **outcome**, the **files touched**, and the **concrete changes**. Numbering is implementation order — earlier items unblock later ones.

---

## 1. Data‑model groundwork

**Outcome:** the storage shape can express everything the new editor needs (poly‑walls, doors, areas as polygons, named labels, viewport state). Backwards compatible with existing 2‑point walls.

Files: [lib/types.ts](lib/types.ts), [lib/db/schema.ts](lib/db/schema.ts), [lib/validations.ts](lib/validations.ts), [lib/store.tsx](lib/store.tsx).

- Extend `FloorPlanElement` discriminated union:
  - `{ type: "wall"; points: {x,y}[]; thickness?: number }` — multi‑segment polyline so a room is one element, not N disconnected segments.
  - `{ type: "divider"; points: {x,y}[] }` — same shape, dashed render.
  - `{ type: "door"; x,y; width; angle; wallId?: string }` — gap that visually breaks the wall it's anchored to.
  - `{ type: "label"; x,y; text; fontSize?: number; rotation?: number }` — point‑anchored text (current label is line‑anchored, awkward).
  - `{ type: "areaShape"; areaId: string; points: {x,y}[]; fill?: string }` — gives an Area a polygon footprint on the plan (see §5).
- Keep the legacy `{x1,y1,x2,y2}` shape readable via a one‑shot migration on load (`loadRestaurantData` in [store.tsx](lib/store.tsx)) → convert to `{ type: "wall", points: [{x:x1,y:y1},{x:x2,y:y2}] }`. Don't write the legacy shape back.
- Add an optional `floorPlanViewport: { width: number; height: number }` to the restaurant row so the canvas can be **larger than 100×100** (see §3 — infinite canvas). Default `{100,100}` for existing rows.
- Update Zod in [validations.ts:170](lib/validations.ts#L170) to match the union.

**Why a union, not separate tables:** keeps a single `floorPlanElements` jsonb blob, which is what's already wired through the API. Discriminated unions are cheap to narrow in TS and the editor switches on `type` everywhere anyway.

---

## 2. Split the monolith

**Outcome:** [floor-plan.tsx](components/admin/floor-plan.tsx) becomes a thin shell. State, input, and rendering each have their own module.

Proposed layout under `components/admin/floor-plan/`:

- `index.tsx` — `<FloorPlanView>` public component, props‑in/store‑out plumbing only.
- `editor-state.ts` — single `useFloorPlanEditor()` hook returning `{ tool, selection, viewport, dispatch }`. Replaces the ~12 `useState` + 4 `useRef` currently scattered across the component.
- `viewport.tsx` — viewport div, pan/zoom math, wheel listener, screen↔world conversion. Owns the `transform` style.
- `toolbar.tsx` — see §6.
- `context-menu.tsx` — see §7.
- `tools/select.ts`, `tools/wall.ts`, `tools/door.ts`, `tools/area.ts`, `tools/label.ts` — one module per tool. Each exports `{ onPointerDown, onPointerMove, onPointerUp, onKeyDown, cursor, hint }`. The viewport's pointer handlers just dispatch into the active tool. This kills the giant `if (toolMode === ...)` chains in `handleViewportPointerMove` / `handleCanvasClick`.
- `render/walls.tsx`, `render/tables.tsx`, `render/areas.tsx`, `render/grid.tsx` — pure SVG components. No event handlers except the one ID‑routing handler in §7.

Selection becomes a single discriminated value: `Selection = { kind: "table"; id } | { kind: "element"; id } | { kind: "vertex"; elementId; index } | null`. This replaces the current pair of `selectedTableId` / `selectedElementId` (two states that can both be set or both null in confusing ways).

---

## 3. Infinite canvas

**Outcome:** the world is unbounded; pan and zoom never run out of room; tables can sit anywhere.

Current state: viewport has `aspectRatio: "5/3"` and `minHeight: 320`; positions are stored as 0–100% of canvas; `screenToCanvasPct` clamps to `[0,100]`. This is a fixed page, not a canvas.

Changes:

- Switch the storage unit from "% of canvas" to **world units** (1 unit = 10 cm, or pick a real‑world unit and document it). Multiply legacy 0–100 values by a constant on migration.
- Drop the `aspectRatio` from the viewport in [floor-plan.tsx:1146-1156](components/admin/floor-plan/index.tsx); make it `flex-1 min-h-[600px]` so it fills its container.
- Remove the `Math.max(0, Math.min(100, …))` clamps in `screenToCanvasPct` and the drag‑bound clamps `Math.min(100 - w, …)` — let coordinates be negative.
- Pan limits: none. Zoom limits: keep `MIN_ZOOM=0.1`, `MAX_ZOOM=8` (wider than today's 0.5/3 — users will want to zoom far out on a big restaurant).
- Render the grid as an SVG `<pattern>` tied to the viewport's visible world rect (see §4) — not a fixed for‑loop from 0 to 100.
- "Fit to content" button: compute bbox of all tables + elements + 5% padding, set `zoom`/`pan` so the bbox fills the viewport. Replaces the current "reset view" which only goes back to 1:1.
- "Center on origin" button: pans (0,0) to viewport center, keeps zoom.

---

## 4. Real grid that respects the toggle

**Outcome:** when "Raster" is on, you see the grid; when off, you don't. Today the grid is gated on `snapEnabled` so toggling snap also hides the grid — those are two different concerns.

- Split state into `snapEnabled` and `gridVisible`. Two toolbar toggles (icons: `Magnet` for snap, `Grid3x3` for visibility).
- Render with SVG `<pattern patternUnits="userSpaceOnUse">` so the grid scales with zoom and tiles infinitely; no per‑line React nodes. Use a major/minor pattern (every 10th line darker) so users can count cells when zoomed out.
- Grid step lives in editor state, default 2 world units, configurable from a small "Raster" popover (steps: 1, 2, 5, 10).
- Snap indicator: when dragging with snap on, draw a 4 px primary‑colored dot at the snapped target so users see *where* it'll land.

---

## 5. Proper area support

**Outcome:** an Area is a real region on the plan — you draw its outline, tables inside it auto‑inherit `areaId`, and the area tints the floor.

Today: areas are name‑only, the floor‑plan tab just filters which tables show; tables get `areaId` from a dropdown in the table modal. Users can't *see* where Bar ends and Terrasse begins.

Changes:

- New tool: **Area** (polygon). Click to add vertices, double‑click or Enter to close. Stored as `type: "areaShape"`.
- Render area polygons under the grid with `fill={area.color ?? auto}`, `fill-opacity: 0.12`, dashed outline in the area's color. Show area name centered (computed centroid).
- Add `color: string | null` to the `Area` row (auto‑pick from a 8‑color palette on create if null).
- **Auto‑assignment:** when a table is dropped or moved, point‑in‑polygon test against all area shapes; assign the table to the matching area. If none match, leave area unchanged. Show a toast "→ Bar" so the user knows.
- The area‑tabs row at the top stays, but the active tab also dims tables outside the area to ~30% opacity instead of hiding them — keeps spatial context.
- "All" tab shows everything at full opacity.
- Edit area shape: in select mode, click the polygon edge to select it; vertex handles appear (see §8).

---

## 6. Toolbar redesign

**Outcome:** a clean, grouped, never‑wrapping toolbar. Today the toolbar is one `flex flex-wrap` row with ~10 controls, conditional sections, and a legend pushed to `ml-auto` — on narrow screens it wraps unpredictably.

Layout: **left rail** (vertical, ~48 px) for tool selection, **top bar** (horizontal, ~36 px) for view controls + selection actions, **bottom strip** for status (zoom %, cursor coords, "X tables placed").

- **Left rail (tool group, single‑select):**
  - Select (V), Pan (H), Wall (W), Divider (D), Door (R), Area (A), Label (T), Eraser (E).
  - Active tool gets primary background; tooltip shows name + shortcut on the right.
- **Top bar:**
  - Snap toggle, Grid toggle, Show‑seats toggle (existing).
  - Zoom group: − / `100%` / + / Fit‑to‑content.
  - Undo/Redo (see §10).
  - Rightmost: legend popover (icon → click opens panel) instead of inline legend that competes for space.
- **Selection contextual bar** (top bar, second row, shown only when something is selected): rotate, resize, duplicate (Ctrl+D), delete, "edit" — same actions as the right‑click menu (§7) but pinned for keyboard‑light users.
- **Status strip:** `Zoom 125% · X: 42, Y: 18 · 12 tables · 4 walls`. Tiny font, secondary color.

The current "Drawing hint" line ("Klicke, um den Endpunkt zu setzen…") moves into the status strip so it doesn't shift the canvas down.

---

## 7. Right‑click context menu

**Outcome:** right‑clicking any object opens a contextual menu of relevant actions; right‑clicking empty canvas opens a "create here" menu.

- Replace `onContextMenu={(e) => e.preventDefault()}` in [floor-plan.tsx:1161](components/admin/floor-plan/index.tsx#L1161) with a real handler that:
  1. Hit‑tests at the cursor (table → element → area → empty).
  2. Sets the selection to that target.
  3. Opens a `<ContextMenu>` portal positioned at `clientX/clientY` (use the existing `Popover` primitive or a thin custom one).
- **Table menu:** Edit, Rotate 90°, Cycle size, Duplicate, Change status →, Combinable with →, Move to area →, Remove from plan, Delete.
- **Wall/divider menu:** Edit thickness (wall only), Convert to divider/wall, Add door at click point, Split segment here, Delete.
- **Vertex menu** (when right‑clicking a vertex handle): Delete vertex, Round corner.
- **Area menu:** Rename, Change color, Edit shape, Delete.
- **Empty canvas menu:** Add table here, Start wall here, Start area here, Add label here, Paste (if clipboard non‑empty).
- Close on outside click, Esc, or item activation.

Component lives in `components/admin/floor-plan/context-menu.tsx`, items are data‑driven (`{ icon, label, shortcut, onClick, danger?, separator? }[]`).

---

## 8. Wall editing — properly

**Outcome:** walls are first‑class shapes, not throwaway lines. You can edit, extend, split, delete, and trim them.

Drawing:
- Click‑click‑click polyline. Each click adds a vertex. Enter or double‑click finishes. Esc cancels (existing behavior, kept).
- While drawing, the in‑flight segment shows: snapped endpoint, length in world units (`3.4 m`), and angle from previous segment (`90°`). Hold Shift to constrain to 0/45/90°.
- Snap to: grid, other wall endpoints (within 6 px screen), other wall segments (perpendicular projection), table edges.

Selection & editing (in select mode):
- Click a wall edge → selects the wall, shows **vertex handles** (round) and **midpoint handles** (square, for inserting a new vertex by dragging).
- Drag a vertex to move it (snapped). Drag a midpoint to insert a vertex there. Right‑click a vertex to delete it (§7).
- Click a vertex with Alt held → splits the wall into two walls at that vertex.
- Selected wall shows a length label per segment.

Deletion:
- Delete/Backspace key with a wall selected (already exists for elements at [floor-plan.tsx:881](components/admin/floor-plan/index.tsx#L881)).
- Right‑click → Delete.
- Eraser tool: click any element to delete; useful for clearing several walls fast.
- The current "Wände löschen" bulk button moves into the legend/overflow popover; it's destructive and shouldn't be one‑click prominent.

Doors:
- Door tool: hover over a wall → cyan preview marker on the wall. Click to drop. Door stores its parametric position along the wall (`wallId` + `t ∈ [0,1]`) so it follows the wall when edited. Default width 0.9 world units, draggable along the wall in select mode.
- Render: white rectangle with an arc showing swing direction; visually breaks the wall stroke with a `mask`.

---

## 9. Pan tool & input model

**Outcome:** click‑dragging works predictably regardless of which tool is active.

Today: left‑drag on empty canvas pans only when in select mode; otherwise it tries to draw. That's surprising — and middle‑click pan is undiscoverable.

- Add a dedicated **Pan** tool (Hand cursor). Always pans on left‑drag.
- **Spacebar held** = temporarily switch to pan tool regardless of active tool (industry‑standard, e.g. Figma, Miro).
- Middle‑click drag = pan everywhere (keep current behavior).
- Trackpad two‑finger scroll = pan; pinch = zoom; Ctrl+wheel = zoom (current wheel‑only zoom is fine but breaks scroll users — detect `e.ctrlKey` to disambiguate).

---

## 10. Undo / redo

**Outcome:** every mutation pushes onto a per‑editor undo stack. Ctrl+Z / Ctrl+Shift+Z.

- Live in `useFloorPlanEditor`. Capture before/after of `floorPlanElements` and table positions.
- 50‑step ring buffer, cleared on tool switch is **not** acceptable — keep it across tool switches; only clear on area‑tab switch (different scope) or explicit reset.
- Coalesce adjacent moves of the same table within 500 ms into one undo step (so dragging doesn't fill the stack).
- Toolbar buttons + keyboard shortcuts. Disabled state when stack is empty.

---

## Out of scope for v1 (called out so they don't sneak in)

- Multi‑select with marquee (nice but doubles selection complexity).
- Layers panel.
- Background image / floor blueprint upload.
- Multi‑floor support (separate plan per floor).
- Real‑time multi‑user editing.

These are all reasonable v2 work; the v1 scope above is already large.

---

## Suggested execution order

1. **§1 data model + migration** — without this, every later change is rework.
2. **§2 file split** — strictly mechanical; do it before adding features so diffs stay reviewable.
3. **§3 infinite canvas + §4 grid + §9 pan/input** — these three touch the viewport math; ship together.
4. **§6 toolbar** — purely visual, can land alongside §3 once new tools exist as stubs.
5. **§8 wall editing** — the big feature; lands on top of the new tool/render split.
6. **§5 areas** — depends on the area‑shape element type from §1 and the polygon tool plumbing from §8.
7. **§7 right‑click menu** — needs hit‑testing infra from §8 and selection model from §2.
8. **§10 undo/redo** — last; needs all mutations routed through the central dispatcher from §2.

Each step is independently mergeable and leaves the editor in a working state.
