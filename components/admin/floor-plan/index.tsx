"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus,
  RotateCw,
  FlipHorizontal,
  Pencil,
  Trash2,
  Move,
  ArrowRightLeft,
  Palette,
  Gamepad2,
} from "lucide-react";
import { useAdminStore } from "@/lib/store";
import { useAccess } from "@/components/access-provider";
import { adminErrorMessage } from "@/lib/admin-errors";
import type { Resource, Table, TableSize, FloorPlanElement, FloorPoint } from "@/lib/types";
import { cn } from "@/lib/utils";

import { Canvas } from "./canvas";
import { ToolRail, ViewBar, SelectionBar } from "./toolbar";
import { ContextMenu, type MenuItem } from "./context-menu";
import { useEditorState } from "./state";
import type { Selection, Tool, Viewport } from "./types";
import { AREA_COLOR_PALETTE, formatCoord, BASELINE_ZOOM } from "./types";
import { contentBounds, splitPolylineAtSegment } from "./geometry";
import { getTableDims, getResourceDims, SIZE_LABELS, STATUS_COLORS, STATUS_LABELS } from "./table-dims";
import { getTableTimer, type TableTimer } from "./table-timer";
import { useCoarsePointer, usePhoneWidth } from "./use-coarse-pointer";
import { LabelEditor } from "./label-editor";

// Height of the canvas: what is left of the window below it, within limits.
const MIN_CANVAS_HEIGHT = 480;
// On a tablet held sideways (1024 to 1366 wide, at most 860 high, as the
// folded status tiles of /admin/tables) the canvas takes what is left, down
// to this, so the plan and its legend stay inside the window (S3CD-04).
const MIN_CANVAS_HEIGHT_SHORT = 300;
const SHORT_LANDSCAPE = "(min-width: 1024px) and (max-width: 1366px) and (max-height: 860px)";
const MAX_CANVAS_HEIGHT = 1000;
// Kept free below the canvas: the legend (live plan), and in the editor also
// the row of tables that are not placed yet.
const LIVE_RESERVE = 52;
const EDITOR_RESERVE = 132;

const AREA_COLOR_NAMES: Record<string, string> = {
  "#ef4444": "Rot",
  "#f97316": "Orange",
  "#eab308": "Gelb",
  "#22c55e": "Grün",
  "#06b6d4": "Türkis",
  "#3b82f6": "Blau",
  "#8b5cf6": "Violett",
  "#ec4899": "Pink",
};

const ELEMENT_LABELS: Record<FloorPlanElement["type"], string> = {
  wall: "Wand",
  divider: "Trennlinie",
  door: "Tür",
  label: "Beschriftung",
  areaShape: "Bereich",
};

function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
}

/** The nearest ancestor that scrolls (the admin shell's page area). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if (overflow === "auto" || overflow === "scroll") return p;
  }
  return null;
}

interface FloorPlanViewProps {
  onEditTable?: (table: Table) => void;
  onAddTable?: () => void;
  /** Asks to delete a table (the host confirms). Offered in the table menu. */
  onDeleteTable?: (table: Table) => void;
  onSelectTable?: (table: Table | null) => void;
  onSelectResource?: (resource: Resource | null) => void;
  /**
   * The live plan: nothing can be moved, tables show their timers, and a
   * click or tap on a table reports it through `onSelectTable`.
   */
  readOnly?: boolean;
  /**
   * Optional: the table the host shows details for. When it goes back to
   * `null` (the panel was closed) the highlight on the plan goes with it.
   */
  selectedTableId?: string | null;
}

export function FloorPlanView({
  onEditTable,
  onAddTable,
  onDeleteTable,
  onSelectTable,
  onSelectResource,
  readOnly = false,
  selectedTableId,
}: FloorPlanViewProps) {
  const {
    tables,
    resources,
    areas,
    reservations,
    stillSeated,
    updateTablePosition,
    updateTable,
    updateResource,
    updateResourcePosition,
    floorPlanElements,
    updateFloorPlanElements,
    updateArea,
    modal,
    showNotice,
  } = useAdminStore();
  // Global keyboard shortcuts (tools, delete, undo, space-pan) must not fire
  // while an admin modal is open on top of the plan.
  const modalOpen = modal.type !== "none";

  // What this person may change. The live plan changes nothing. In the
  // editor the plan itself (positions, sizes, walls, labels) needs
  // `floorplan.edit`, the tables (name, seats, area) `tables.manage`, and
  // the state of a table `tables.set_status`. The server checks the same.
  const { can } = useAccess();
  const canEditPlan = !readOnly && can("floorplan.edit");
  const canManage = !readOnly && can("tables.manage");
  const canSetStatus = !readOnly && can("tables.set_status");
  const coarse = useCoarsePointer();

  // A request the server refuses anyway answers in German; say so.
  const attempt = useCallback(
    (work: Promise<unknown>) => {
      work.catch((err: unknown) => showNotice({ text: adminErrorMessage(err), tone: "error" }));
    },
    [showNotice],
  );
  const saveTable = useCallback(
    (id: string, data: Record<string, unknown>) => attempt(updateTable(id, data)),
    [attempt, updateTable],
  );
  const saveResource = useCallback(
    (id: string, data: Record<string, unknown>) => attempt(updateResource(id, data)),
    [attempt, updateResource],
  );
  const saveArea = useCallback(
    (id: string, data: Record<string, unknown>) => attempt(updateArea(id, data)),
    [attempt, updateArea],
  );

  const { state, dispatch, snapshot } = useEditorState();
  const [selectedAreaId, setSelectedAreaId] = useState<string>("all");
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: MenuItem[];
  } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [spacebarPan, setSpacebarPan] = useState(false);
  const [vpSize, setVpSize] = useState({ w: 0, h: 0 });
  const [menuAnchorKey, setMenuAnchorKey] = useState(0);

  // Stable callback so the canvas's resize observer effect doesn't re-attach
  // on every parent render (which used to feed back into setVpSize and cause
  // an infinite render loop that locked up the page → router stuck).
  const onViewportSize = useCallback((w: number, h: number) => {
    setVpSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
  }, []);

  // Tracks whether the user has done anything that should freeze the
  // initial-fit logic (panned/zoomed manually, dragged a table, drew an
  // element, etc). Without this, adding the first wall on an empty restaurant
  // would cause the view to snap to that wall.
  const userInteractedRef = useRef(false);
  // What the last automatic fit was made for (canvas size, and on the live
  // plan also the extent of the plan), so the same input fits only once.
  const fittedForRef = useRef<string | null>(null);

  // Space = pan is only hijacked while the canvas wrapper has focus or the
  // pointer is over it; elsewhere on the page Space keeps its default
  // behaviour (button activation, page scroll).
  const canvasFocusedRef = useRef(false);
  const pointerOverCanvasRef = useRef(false);

  // Wrapper around updateFloorPlanElements that snapshots on the way out so
  // any *external* mutation (toolbar buttons, context menu actions) is undoable
  // even when it isn't routed through the canvas. Any element edit also counts
  // as a user interaction → freezes the initial auto-fit so it doesn't snap
  // the view to the just-edited element.
  const commitElements = useCallback(
    (next: FloorPlanElement[]) => {
      userInteractedRef.current = true;
      updateFloorPlanElements(next);
    },
    [updateFloorPlanElements],
  );

  // ── Visible tables ────────────────────────────────────────────────
  const visibleTables = useMemo(
    () =>
      tables.filter(
        (t) => selectedAreaId === "all" || t.areaId === selectedAreaId,
      ),
    [tables, selectedAreaId],
  );
  const placedTables = useMemo(
    () => tables.filter((t) => t.posX != null && t.posY != null),
    [tables],
  );
  const unplacedTables = useMemo(
    () => visibleTables.filter((t) => t.posX == null || t.posY == null),
    [visibleTables],
  );

  // ── Activities (resources) ─────────────────────────────────────────
  const placedResources = useMemo(
    () => resources.filter((r) => r.posX != null && r.posY != null),
    [resources],
  );
  const unplacedResources = useMemo(
    () => resources.filter((r) => r.posX == null || r.posY == null),
    [resources],
  );

  // ── Live table timers (read-only / operational view only) ──────────
  // A coarse "now" tick keeps the slot countdowns moving even when nothing
  // else in the store changes. 30s is plenty for minute-resolution display.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!readOnly) return;
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, [readOnly]);

  const tableTimers = useMemo(() => {
    const map = new Map<string, TableTimer>();
    if (!readOnly) return map;
    for (const t of tables) {
      // With the parties still seated from an earlier day (S2SS-01).
      const timer = getTableTimer(t, [...stillSeated, ...reservations], now);
      if (timer) map.set(t.id, timer);
    }
    return map;
  }, [readOnly, tables, reservations, stillSeated, now]);

  // ── Spacebar = temporary Pan ───────────────────────────────────────
  useEffect(() => {
    if (!canEditPlan) return;
    function isTextInput(t: EventTarget | null) {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
    }
    function down(e: KeyboardEvent) {
      if (isTextInput(e.target)) return;
      if (modalOpen) return;
      if (!canvasFocusedRef.current && !pointerOverCanvasRef.current) return;
      if (e.code === "Space" && !spacebarPan) {
        e.preventDefault();
        setSpacebarPan(true);
      }
    }
    function up(e: KeyboardEvent) {
      if (e.code === "Space") setSpacebarPan(false);
    }
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [spacebarPan, canEditPlan, modalOpen]);
  // If a modal opens mid-press, don't leave the canvas stuck in pan mode.
  const effectiveSpacebarPan = spacebarPan && !modalOpen;

  // ── Tool keybindings (V/H/W/D/O/A/T/E) ─────────────────────────────
  // R is not a tool: it turns what is selected (further down).
  useEffect(() => {
    if (!canEditPlan) return;
    function isTextInput(t: EventTarget | null) {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
    }
    function onKey(e: KeyboardEvent) {
      if (isTextInput(e.target)) return;
      if (modalOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const map: Record<string, Tool> = {
        v: "select",
        h: "pan",
        w: "wall",
        d: "divider",
        o: "door",
        a: "area",
        t: "label",
        e: "eraser",
      };
      const t = map[e.key.toLowerCase()];
      if (t) {
        e.preventDefault();
        dispatch({ type: "set-tool", tool: t });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch, canEditPlan, modalOpen]);

  // ── Undo/redo (Ctrl+Z / Ctrl+Shift+Z) ──────────────────────────────
  useEffect(() => {
    if (!canEditPlan) return;
    function isTextInput(t: EventTarget | null) {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
    }
    function onKey(e: KeyboardEvent) {
      if (isTextInput(e.target)) return;
      if (modalOpen) return;
      const isUndo = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey;
      const isRedo =
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && e.shiftKey) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y");
      if (isUndo) {
        e.preventDefault();
        if (state.undoStack.length === 0) return;
        const previous = state.undoStack[state.undoStack.length - 1];
        dispatch({ type: "undo", current: floorPlanElements });
        commitElements(previous);
      } else if (isRedo) {
        e.preventDefault();
        if (state.redoStack.length === 0) return;
        const next = state.redoStack[state.redoStack.length - 1];
        dispatch({ type: "redo", current: floorPlanElements });
        commitElements(next);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.undoStack, state.redoStack, floorPlanElements, dispatch, commitElements, canEditPlan, modalOpen]);

  // ── Delete / Backspace ─────────────────────────────────────────────
  useEffect(() => {
    if (!canEditPlan) return;
    function isTextInput(t: EventTarget | null) {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
    }
    function onKey(e: KeyboardEvent) {
      if (isTextInput(e.target)) return;
      if (modalOpen) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const sel = state.selection;
      if (!sel) return;
      e.preventDefault();
      if (sel.kind === "element") {
        snapshot(floorPlanElements);
        const target = floorPlanElements.find((el) => el.id === sel.id);
        // Walls / dividers: pop the LAST segment instead of nuking the whole
        // wall. Repeat-press peels back one segment per keystroke; once only
        // a single segment is left, the next press removes the wall.
        // Shift+Backspace bypasses this and deletes the whole element.
        if (
          target &&
          (target.type === "wall" || target.type === "divider") &&
          target.points.length > 2 &&
          !e.shiftKey
        ) {
          const next = floorPlanElements.map((el) =>
            el.id === sel.id && (el.type === "wall" || el.type === "divider")
              ? { ...el, points: el.points.slice(0, -1) }
              : el,
          );
          commitElements(next);
          // Keep the element selected so further presses keep peeling.
          return;
        }
        commitElements(floorPlanElements.filter((el) => el.id !== sel.id));
        dispatch({ type: "set-selection", selection: null });
      } else if (sel.kind === "vertex") {
        snapshot(floorPlanElements);
        const next = floorPlanElements.flatMap((el) => {
          if (el.id !== sel.elementId) return [el];
          if (el.type !== "wall" && el.type !== "divider" && el.type !== "areaShape") return [el];
          const points = el.points.filter((_, i) => i !== sel.index);
          const minPts = el.type === "areaShape" ? 3 : 2;
          if (points.length < minPts) return []; // delete the whole element
          return [{ ...el, points }];
        });
        commitElements(next);
        dispatch({ type: "set-selection", selection: null });
      } else if (sel.kind === "table") {
        // Don't delete the table; just unplace it.
        saveTable(sel.id, { posX: null, posY: null });
      } else if (sel.kind === "resource") {
        // Don't delete the activity; just unplace it.
        saveResource(sel.id, { posX: null, posY: null });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.selection, floorPlanElements, snapshot, commitElements, dispatch, saveTable, saveResource, canEditPlan, modalOpen]);

  // ── Fit to what is placed ──────────────────────────────────────────
  // Until somebody pans, zooms or edits, the view shows everything that is
  // placed as large as the canvas allows. It follows when the canvas changes
  // size (a tablet turned on its side, the window resized) and, on the live
  // plan, when the plan itself changes. In the editor a change of the plan
  // never moves the view: adding a wall must not make the room jump.
  // On a phone an area is not only brought out, the view goes to it.
  const phone = usePhoneWidth();
  const shownArea = phone ? selectedAreaId : "all";
  const planBounds = useMemo(() => {
    const whole = contentBounds(
      placedTables,
      floorPlanElements,
      getTableDims,
      placedResources.map((r) => ({ x: r.posX!, y: r.posY!, ...getResourceDims(r) })),
    );
    if (shownArea === "all") return whole;
    return (
      contentBounds(
        placedTables.filter((t) => t.areaId === shownArea),
        floorPlanElements.filter((el) => el.type === "areaShape" && el.areaId === shownArea),
        getTableDims,
      ) ?? whole
    );
  }, [placedTables, floorPlanElements, placedResources, shownArea]);
  const thumb = useMemo(() => {
    if (!phone || placedTables.length === 0) return undefined;
    return Math.min(...placedTables.map((t) => Math.min(...Object.values(getTableDims(t)))));
  }, [phone, placedTables]);
  useEffect(() => {
    if (vpSize.w === 0 || vpSize.h === 0) return;
    if (userInteractedRef.current) return;

    const bounds = planBounds;
    const hasContent = bounds && (bounds.maxX - bounds.minX >= 1 || bounds.maxY - bounds.minY >= 1);

    if (hasContent) {
      const size = `${vpSize.w}x${vpSize.h} ${shownArea}`;
      const key = readOnly
        ? `${size}|${bounds.minX},${bounds.minY},${bounds.maxX},${bounds.maxY}`
        : size;
      if (fittedForRef.current === key) return;
      fittedForRef.current = key;
      dispatch({ type: "fit-to", bounds, viewportW: vpSize.w, viewportH: vpSize.h, thumb });
    } else if (fittedForRef.current == null) {
      // Tentative default while we wait for content (initial state is the
      // 100 % zoom with the origin in the corner). Only override if the
      // viewport is still at its initial state (BASELINE_ZOOM, no pan).
      const v = state.viewport;
      if (v.zoom === BASELINE_ZOOM && v.panX === 0 && v.panY === 0) {
        dispatch({
          type: "set-viewport",
          viewport: { zoom: BASELINE_ZOOM, panX: vpSize.w / 2, panY: vpSize.h / 3 },
        });
      }
    }
  }, [vpSize, planBounds, readOnly, shownArea, thumb, state.viewport, dispatch]);

  // ── Canvas height: use what the window has left ────────────────────
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const [canvasHeight, setCanvasHeight] = useState<number | null>(null);
  const toolRailShown = canEditPlan;
  useEffect(() => {
    const el = canvasWrapRef.current;
    const scroller = el ? scrollParent(el) : null;
    if (!el || !scroller) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const free = scroller.clientHeight - top - (readOnly ? LIVE_RESERVE : EDITOR_RESERVE);
      const least = window.matchMedia(SHORT_LANDSCAPE).matches ? MIN_CANVAS_HEIGHT_SHORT : MIN_CANVAS_HEIGHT;
      const next = Math.round(Math.max(least, Math.min(MAX_CANVAS_HEIGHT, free)));
      setCanvasHeight((prev) => (prev === next ? prev : next));
    };
    const ro = new ResizeObserver(measure);
    // What stands above the canvas can change its height after the first
    // measurement (the header wrapping, the tiles folding, the areas
    // arriving): every element above it, up to the scroller, is watched too.
    // None of them depends on the canvas's height, so this settles at once
    // (S3CD-04).
    const watch = () => {
      ro.disconnect();
      ro.observe(scroller);
      for (let node: Element | null = el; node && node !== scroller; node = node.parentElement) {
        for (let above = node.previousElementSibling; above; above = above.previousElementSibling) ro.observe(above);
      }
    };
    watch();
    // An element that arrives above it later is new and so not watched yet:
    // the admin layout's notices load after the page (the Impressum notice of
    // M-015 pushed the plan 100 px below a 1024x768 window). A child added to
    // or removed from any ancestor up to the scroller is watched and measured.
    const mo = new MutationObserver(() => {
      watch();
      measure();
    });
    for (let node: Element | null = el.parentElement; node; node = node.parentElement) {
      mo.observe(node, { childList: true });
      if (node === scroller) break;
    }
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
    // What stands above the canvas (the row of areas, the tools) moves it.
  }, [readOnly, areas.length, toolRailShown]);

  // The host closed its details: drop the highlight of that table.
  const lastSelectedTableIdRef = useRef(selectedTableId);
  useEffect(() => {
    const before = lastSelectedTableIdRef.current;
    lastSelectedTableIdRef.current = selectedTableId;
    if (before != null && selectedTableId === null) {
      dispatch({ type: "set-selection", selection: null });
    }
  }, [selectedTableId, dispatch]);

  // ── Selected table convenience ─────────────────────────────────────
  const selectedTable = useMemo(() => {
    const sel = state.selection;
    if (sel?.kind !== "table") return null;
    return tables.find((t) => t.id === sel.id) ?? null;
  }, [state.selection, tables]);

  const selectedElement = useMemo(() => {
    const sel = state.selection;
    if (sel?.kind !== "element") return null;
    return floorPlanElements.find((el) => el.id === sel.id) ?? null;
  }, [state.selection, floorPlanElements]);

  const selectedResource = useMemo(() => {
    const sel = state.selection;
    if (sel?.kind !== "resource") return null;
    return resources.find((r) => r.id === sel.id) ?? null;
  }, [state.selection, resources]);

  // The selection bar floats over the canvas. It stands at the top while
  // the selection is in the lower half of the canvas and at the bottom
  // otherwise, so it never lies on the table it belongs to.
  const selectionBarAtBottom = useMemo(() => {
    let y: number | null = null;
    if (selectedTable && selectedTable.posY != null) {
      y = selectedTable.posY + getTableDims(selectedTable).h / 2;
    } else if (selectedResource && selectedResource.posY != null) {
      y = selectedResource.posY + getResourceDims(selectedResource).h / 2;
    } else if (selectedElement) {
      y =
        selectedElement.type === "door" || selectedElement.type === "label"
          ? selectedElement.y
          : selectedElement.points.reduce((sum, p) => sum + p.y, 0) / Math.max(1, selectedElement.points.length);
    }
    if (y == null || vpSize.h === 0) return false;
    return y * state.viewport.zoom + state.viewport.panY < vpSize.h / 2;
  }, [selectedTable, selectedResource, selectedElement, state.viewport, vpSize.h]);

  // ── Place an unplaced table into the next free spot ────────────────
  const placeTable = useCallback(
    async (tableId: string) => {
      const table = tables.find((t) => t.id === tableId);
      if (!table) return;
      const occupied = placedTables.map((t) => ({
        x: t.posX!,
        y: t.posY!,
        ...getTableDims(t),
      }));
      let px = 5;
      let py = 5;
      outer: for (let col = 0; col < 8; col++) {
        for (let row = 0; row < 8; row++) {
          const tx = 5 + col * 13;
          const ty = 5 + row * 11;
          const { w, h } = getTableDims(table);
          const clash = occupied.some(
            (o) =>
              tx < o.x + o.w + 2 &&
              tx + w > o.x - 2 &&
              ty < o.y + o.h + 2 &&
              ty + h > o.y - 2,
          );
          if (!clash) {
            px = tx;
            py = ty;
            break outer;
          }
        }
      }
      await updateTablePosition(tableId, px, py);
    },
    [tables, placedTables, updateTablePosition],
  );

  const rotateSelectedTable = useCallback(() => {
    if (!selectedTable) return;
    saveTable(selectedTable.id, {
      rotation: ((selectedTable.rotation ?? 0) + 90) % 360,
    });
  }, [selectedTable, saveTable]);

  const cycleSizeSelectedTable = useCallback(() => {
    if (!selectedTable) return;
    saveTable(selectedTable.id, { size: nextSize(selectedTable.size) });
  }, [selectedTable, saveTable]);

  // ── Place an unplaced activity into the next free spot ─────────────
  const placeResource = useCallback(
    async (resourceId: string) => {
      const resource = resources.find((r) => r.id === resourceId);
      if (!resource) return;
      // Avoid overlapping already-placed tables and activities.
      const occupied = [
        ...placedTables.map((t) => ({ x: t.posX!, y: t.posY!, ...getTableDims(t) })),
        ...placedResources.map((r) => ({ x: r.posX!, y: r.posY!, ...getResourceDims(r) })),
      ];
      const { w, h } = getResourceDims(resource);
      let px = 5;
      let py = 5;
      outer: for (let col = 0; col < 8; col++) {
        for (let row = 0; row < 8; row++) {
          const tx = 5 + col * 14;
          const ty = 5 + row * 11;
          const clash = occupied.some(
            (o) =>
              tx < o.x + o.w + 2 &&
              tx + w > o.x - 2 &&
              ty < o.y + o.h + 2 &&
              ty + h > o.y - 2,
          );
          if (!clash) {
            px = tx;
            py = ty;
            break outer;
          }
        }
      }
      await updateResourcePosition(resourceId, px, py);
    },
    [resources, placedTables, placedResources, updateResourcePosition],
  );

  const rotateSelectedResource = useCallback(() => {
    if (!selectedResource) return;
    saveResource(selectedResource.id, {
      rotation: ((selectedResource.rotation ?? 0) + 90) % 360,
    });
  }, [selectedResource, saveResource]);

  const rotateDoor = useCallback(
    (id: string) => {
      snapshot(floorPlanElements);
      commitElements(floorPlanElements.map((e) => (e.id === id && e.type === "door" ? { ...e, angle: (e.angle + 90) % 360 } : e)));
    },
    [floorPlanElements, snapshot, commitElements],
  );
  const flipDoor = useCallback(
    (id: string) => {
      snapshot(floorPlanElements);
      commitElements(floorPlanElements.map((e) => (e.id === id && e.type === "door" ? { ...e, flipped: !e.flipped } : e)));
    },
    [floorPlanElements, snapshot, commitElements],
  );

  // ── R turns the selection by 90° ───────────────────────────────────
  // The selection bar says "Drehen (R)"; the door tool is on O.
  useEffect(() => {
    if (!canEditPlan) return;
    function onKey(e: KeyboardEvent) {
      if (isTypingTarget(e.target) || modalOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() !== "r") return;
      if (selectedTable) rotateSelectedTable();
      else if (selectedResource) rotateSelectedResource();
      else if (selectedElement?.type === "door") rotateDoor(selectedElement.id);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEditPlan, modalOpen, selectedTable, selectedResource, selectedElement, rotateSelectedTable, rotateSelectedResource, rotateDoor]);

  // ── Label text: a small field on the plan, not a browser prompt ────
  const [labelEditor, setLabelEditor] = useState<{
    /** The label being renamed, or null for a new one. */
    id: string | null;
    x: number;
    y: number;
    text: string;
  } | null>(null);
  const requestLabel = useCallback((at: FloorPoint) => {
    setLabelEditor({ id: null, x: at.x, y: at.y, text: "" });
  }, []);
  const editLabel = useCallback(
    (id: string) => {
      const el = floorPlanElements.find((e) => e.id === id);
      if (!el || el.type !== "label") return;
      setLabelEditor({ id, x: el.x, y: el.y, text: el.text });
    },
    [floorPlanElements],
  );
  const saveLabel = useCallback(() => {
    const editor = labelEditor;
    if (!editor) return;
    setLabelEditor(null);
    const text = editor.text.trim();
    if (text === "") return;
    if (editor.id) {
      const current = floorPlanElements.find((e) => e.id === editor.id);
      if (!current || current.type !== "label" || current.text === text) return;
      snapshot(floorPlanElements);
      commitElements(floorPlanElements.map((e) => (e.id === editor.id && e.type === "label" ? { ...e, text } : e)));
      return;
    }
    const id = crypto.randomUUID();
    snapshot(floorPlanElements);
    commitElements([...floorPlanElements, { id, type: "label", x: editor.x, y: editor.y, text }]);
    dispatch({ type: "set-selection", selection: { kind: "element", id } });
  }, [labelEditor, floorPlanElements, snapshot, commitElements, dispatch]);

  // ── Context menu builders ──────────────────────────────────────────
  // Every entry needs the permission its request needs.
  const buildTableMenu = useCallback(
    (id: string): MenuItem[] => {
      const t = tables.find((x) => x.id === id);
      if (!t) return [];
      const items: MenuItem[] = [
        { kind: "header", label: t.name },
      ];
      if (onEditTable && canManage) {
        items.push({
          kind: "item",
          label: "Bearbeiten",
          icon: <Pencil className="w-3.5 h-3.5" />,
          onClick: () => onEditTable(t),
        });
      }
      if (canEditPlan) {
        items.push(
          { kind: "item", label: "Drehen 90°", icon: <RotateCw className="w-3.5 h-3.5" />, onClick: () => saveTable(id, { rotation: ((t.rotation ?? 0) + 90) % 360 }) },
          { kind: "item", label: `Größe → ${SIZE_LABELS[nextSize(t.size)]}`, onClick: () => saveTable(id, { size: nextSize(t.size) }) },
        );
      }
      if (canSetStatus) {
        items.push({
          kind: "submenu",
          label: "Status ändern",
          items: (Object.entries(STATUS_LABELS) as [keyof typeof STATUS_LABELS, string][]).map(([s, label]) => ({
            kind: "item",
            label,
            icon: <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />,
            onClick: () => saveTable(id, { status: s }),
          })),
        });
      }
      if (canManage) {
        items.push({
          kind: "submenu",
          label: "Bereich",
          items: [
            { kind: "item", label: "Kein Bereich", onClick: () => saveTable(id, { areaId: null }) },
            ...areas.map<MenuItem>((a) => ({
              kind: "item",
              label: a.name,
              icon: a.color ? <span className="w-2 h-2 rounded-full" style={{ background: a.color }} /> : undefined,
              onClick: () => saveTable(id, { areaId: a.id }),
            })),
          ],
        });
      }
      if (canEditPlan) {
        items.push(
          { kind: "separator" },
          {
            kind: "item",
            label: "Vom Plan entfernen",
            icon: <Move className="w-3.5 h-3.5" />,
            onClick: () => saveTable(id, { posX: null, posY: null }),
          },
        );
      }
      if (onDeleteTable && canManage) {
        if (!canEditPlan) items.push({ kind: "separator" });
        items.push({
          kind: "item",
          label: "Tisch löschen …",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          danger: true,
          onClick: () => onDeleteTable(t),
        });
      }
      return items;
    },
    [tables, areas, onEditTable, onDeleteTable, saveTable, canManage, canEditPlan, canSetStatus],
  );

  const buildResourceMenu = useCallback(
    (id: string): MenuItem[] => {
      const r = resources.find((x) => x.id === id);
      if (!r) return [];
      const status = r.floorStatus ?? "free";
      return [
        { kind: "header", label: r.name },
        {
          kind: "item",
          label: `Status: ${STATUS_LABELS[status]}`,
          icon: <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[status].dot)} />,
          // Status is derived from live bookings — display only.
          onClick: () => {},
        },
        {
          kind: "item",
          label: "Drehen 90°",
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onClick: () => saveResource(id, { rotation: ((r.rotation ?? 0) + 90) % 360 }),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Vom Plan entfernen",
          icon: <Move className="w-3.5 h-3.5" />,
          onClick: () => saveResource(id, { posX: null, posY: null }),
        },
      ];
    },
    [resources, saveResource],
  );

  const buildElementMenu = useCallback(
    (id: string, segmentIndex?: number): MenuItem[] => {
      const el = floorPlanElements.find((e) => e.id === id);
      if (!el) return [];
      const items: MenuItem[] = [];
      if (el.type === "wall") {
        items.push(
          { kind: "header", label: "Wand" },
          { kind: "item", label: "In Trennlinie umwandeln", icon: <ArrowRightLeft className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "wall" ? { id: e.id, type: "divider" as const, points: e.points } : e)) },
        );
      } else if (el.type === "divider") {
        items.push(
          { kind: "header", label: "Trennlinie" },
          { kind: "item", label: "In Wand umwandeln", icon: <ArrowRightLeft className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "divider" ? { id: e.id, type: "wall" as const, points: e.points } : e)) },
        );
      } else if (el.type === "door") {
        items.push(
          { kind: "header", label: "Tür" },
          { kind: "item", label: "Drehen 90°", icon: <RotateCw className="w-3.5 h-3.5" />, onClick: () => rotateDoor(id) },
          { kind: "item", label: "Spiegeln", icon: <FlipHorizontal className="w-3.5 h-3.5" />, onClick: () => flipDoor(id) },
        );
      } else if (el.type === "label") {
        items.push(
          { kind: "header", label: "Beschriftung" },
          {
            kind: "item",
            label: "Text bearbeiten",
            icon: <Pencil className="w-3.5 h-3.5" />,
            onClick: () => editLabel(id),
          },
        );
      } else if (el.type === "areaShape") {
        const area = areas.find((a) => a.id === el.areaId);
        items.push(
          { kind: "header", label: `Bereich: ${area?.name ?? "?"}` },
          // The colour belongs to the area, which is table management.
          ...(canManage && area
            ? [{
                kind: "submenu" as const,
                label: "Farbe",
                icon: <Palette className="w-3.5 h-3.5" />,
                items: AREA_COLOR_PALETTE.map<MenuItem>((c) => ({
                  kind: "item",
                  label: AREA_COLOR_NAMES[c] ?? c,
                  icon: <span className="w-3 h-3 rounded-sm" style={{ background: c }} />,
                  onClick: () => saveArea(area.id, { color: c }),
                })),
              }]
            : []),
          {
            kind: "submenu",
            label: "Bereich zuweisen",
            items: areas.map<MenuItem>((a) => ({
              kind: "item",
              label: a.name,
              onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "areaShape" ? { ...e, areaId: a.id } : e)),
            })),
          },
        );
      }
      items.push({ kind: "separator" });

      // Per-segment delete for polylines: splits the wall if a middle
      // segment is removed, drops a vertex if an end segment is removed.
      const isPolyline = el.type === "wall" || el.type === "divider";
      if (isPolyline && segmentIndex != null && segmentIndex >= 0) {
        items.push({
          kind: "item",
          label: "Segment löschen",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          onClick: () => {
            snapshot(floorPlanElements);
            const target = floorPlanElements.find((e) => e.id === id);
            if (!target || (target.type !== "wall" && target.type !== "divider")) return;
            const pieces = splitPolylineAtSegment(target.points, segmentIndex);
            const next: FloorPlanElement[] = [];
            for (const e of floorPlanElements) {
              if (e.id !== id) { next.push(e); continue; }
              for (const pts of pieces) {
                next.push({ ...target, id: crypto.randomUUID(), points: pts });
              }
            }
            commitElements(next);
            dispatch({ type: "set-selection", selection: null });
          },
        });
      }

      items.push({
        kind: "item",
        label: isPolyline ? "Ganzes Element löschen" : "Löschen",
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onClick: () => {
          snapshot(floorPlanElements);
          commitElements(floorPlanElements.filter((e) => e.id !== id));
          dispatch({ type: "set-selection", selection: null });
        },
      });
      return items;
    },
    [floorPlanElements, areas, commitElements, snapshot, dispatch, saveArea, canManage, rotateDoor, flipDoor, editLabel],
  );

  const buildVertexMenu = useCallback(
    (elementId: string, index: number): MenuItem[] => {
      return [
        { kind: "header", label: "Eckpunkt" },
        {
          kind: "item",
          label: "Eckpunkt löschen",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          danger: true,
          onClick: () => {
            snapshot(floorPlanElements);
            const next = floorPlanElements.flatMap((el) => {
              if (el.id !== elementId) return [el];
              if (el.type !== "wall" && el.type !== "divider" && el.type !== "areaShape") return [el];
              const points = el.points.filter((_, i) => i !== index);
              const minPts = el.type === "areaShape" ? 3 : 2;
              if (points.length < minPts) return [];
              return [{ ...el, points }];
            });
            commitElements(next);
            dispatch({ type: "set-selection", selection: null });
          },
        },
      ];
    },
    [floorPlanElements, snapshot, commitElements, dispatch],
  );

  const buildEmptyMenu = useCallback(
    (worldX: number, worldY: number): MenuItem[] => {
      const items: MenuItem[] = [
        { kind: "header", label: `Hier (${formatCoord(worldX)}, ${formatCoord(worldY)})` },
      ];
      if (canEditPlan) {
        items.push(
          { kind: "item", label: "Wand zeichnen", onClick: () => dispatch({ type: "set-tool", tool: "wall" }) },
          { kind: "item", label: "Bereich zeichnen", onClick: () => dispatch({ type: "set-tool", tool: "area" }) },
          { kind: "item", label: "Beschriftung hinzufügen", onClick: () => requestLabel({ x: Math.round(worldX), y: Math.round(worldY) }) },
        );
      }
      if (onAddTable && canManage) {
        if (canEditPlan) items.push({ kind: "separator" });
        items.push({ kind: "item", label: "Neuer Tisch", icon: <Plus className="w-3.5 h-3.5" />, onClick: onAddTable });
      }
      return items;
    },
    [dispatch, onAddTable, canEditPlan, canManage, requestLabel],
  );

  // ── Canvas callbacks ───────────────────────────────────────────────
  const setSelection = useCallback(
    (s: Selection) => {
      dispatch({ type: "set-selection", selection: s });
      if (s?.kind === "table") {
        const t = tables.find((x) => x.id === s.id) ?? null;
        onSelectTable?.(t);
        onSelectResource?.(null);
      } else if (s?.kind === "resource") {
        const r = resources.find((x) => x.id === s.id) ?? null;
        onSelectResource?.(r);
        onSelectTable?.(null);
      } else {
        onSelectTable?.(null);
        onSelectResource?.(null);
      }
    },
    [dispatch, tables, resources, onSelectTable, onSelectResource],
  );

  // Pan/zoom from canvas gestures = user has interacted, freeze auto-fit.
  const setViewport = useCallback(
    (v: Viewport) => {
      userInteractedRef.current = true;
      dispatch({ type: "set-viewport", viewport: v });
    },
    [dispatch],
  );


  const onCanvasContextRequest = useCallback(
    (
      clientX: number,
      clientY: number,
      target:
        | { kind: "table"; id: string }
        | { kind: "resource"; id: string }
        | { kind: "element"; id: string; segmentIndex?: number }
        | { kind: "vertex"; elementId: string; index: number }
        | { kind: "empty"; worldX: number; worldY: number },
    ) => {
      // The live plan has no menu: a right click or a long press on a table
      // selects it like a click, and the host shows its details.
      if (readOnly) return;
      let items: MenuItem[] = [];
      if (target.kind === "table") items = buildTableMenu(target.id);
      else if (target.kind === "resource") items = canEditPlan ? buildResourceMenu(target.id) : [];
      else if (target.kind === "element") items = buildElementMenu(target.id, target.segmentIndex);
      else if (target.kind === "vertex") items = buildVertexMenu(target.elementId, target.index);
      else items = buildEmptyMenu(target.worldX, target.worldY);
      // A menu with nothing but its heading is no menu.
      if (items.some((it) => it.kind === "item" || it.kind === "submenu")) {
        setMenuAnchorKey((k) => k + 1);
        setContextMenu({ x: clientX, y: clientY, items });
      }
    },
    [readOnly, canEditPlan, buildTableMenu, buildResourceMenu, buildElementMenu, buildVertexMenu, buildEmptyMenu],
  );

  /** "Mehr" in the selection bar: the same menu, below the button. */
  const openSelectionMenu = useCallback(
    (anchor: HTMLElement) => {
      const sel = state.selection;
      if (!sel) return;
      const rect = anchor.getBoundingClientRect();
      if (sel.kind === "table") onCanvasContextRequest(rect.left, rect.bottom + 4, { kind: "table", id: sel.id });
      else if (sel.kind === "resource") onCanvasContextRequest(rect.left, rect.bottom + 4, { kind: "resource", id: sel.id });
      else if (sel.kind === "element") onCanvasContextRequest(rect.left, rect.bottom + 4, { kind: "element", id: sel.id });
    },
    [state.selection, onCanvasContextRequest],
  );

  const onCanvasTableActivate = useCallback(
    (t: Table) => {
      if (onEditTable && canManage) onEditTable(t);
    },
    [onEditTable, canManage],
  );

  // ── Toolbar handlers ───────────────────────────────────────────────
  const fitToContent = useCallback(() => {
    userInteractedRef.current = true;
    const bounds = contentBounds(placedTables, floorPlanElements, getTableDims);
    if (!bounds || vpSize.w === 0) {
      dispatch({ type: "reset-view" });
      return;
    }
    dispatch({ type: "fit-to", bounds, viewportW: vpSize.w, viewportH: vpSize.h });
  }, [placedTables, floorPlanElements, vpSize, dispatch]);

  const zoomBy = useCallback((dir: 1 | -1) => {
    userInteractedRef.current = true;
    if (vpSize.w === 0) return;
    dispatch({ type: "zoom-at", cursorX: vpSize.w / 2, cursorY: vpSize.h / 2, direction: dir });
  }, [vpSize, dispatch]);

  const undoOne = useCallback(() => {
    if (state.undoStack.length === 0) return;
    const previous = state.undoStack[state.undoStack.length - 1];
    dispatch({ type: "undo", current: floorPlanElements });
    commitElements(previous);
  }, [state.undoStack, floorPlanElements, dispatch, commitElements]);

  const redoOne = useCallback(() => {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack[state.redoStack.length - 1];
    dispatch({ type: "redo", current: floorPlanElements });
    commitElements(next);
  }, [state.redoStack, floorPlanElements, dispatch, commitElements]);

  const areaOptions = useMemo(
    () => [{ id: "all", name: "Alle Bereiche", color: null as string | null }, ...areas.map((a) => ({ id: a.id, name: a.name, color: a.color }))],
    [areas],
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Area tabs (also acts as a 'focus' filter — non-active tables dim) */}
      {/* One row that scrolls sideways on a phone, so the areas do not push
          the plan off the screen. A row that scrolls cuts off what stands
          out of it, so the buttons' focus rings get 4 px of padding. */}
      <div className="flex items-center gap-1.5 flex-wrap max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:-mx-4 max-sm:px-4 max-sm:py-1 max-sm:-my-1 pointer-coarse:gap-y-2.5">
        {areaOptions.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={selectedAreaId === a.id}
            onClick={() => {
              if (phone) {
                // Also after somebody moved the plan.
                userInteractedRef.current = false;
                if (selectedAreaId === a.id && planBounds) {
                  dispatch({ type: "fit-to", bounds: planBounds, viewportW: vpSize.w, viewportH: vpSize.h, thumb });
                }
              }
              setSelectedAreaId(a.id);
              setSelection(null);
            }}
            className={cn(
              // The same plain filter buttons as above the table list, not
              // caps pills. For a finger 44 px high (owner, 2026-10-12).
              "relative flex flex-shrink-0 items-center gap-1.5 px-3 h-8 pointer-coarse:h-11 pointer-coarse:px-4 rounded-md text-sm font-medium whitespace-nowrap transition-colors",
              selectedAreaId === a.id
                ? "bg-[var(--color-primary)] text-white"
                : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-high)]",
            )}
          >
            {a.color && (
              <span className="w-2 h-2 rounded-full" style={{ background: a.color }} />
            )}
            {a.name}
          </button>
        ))}
      </div>

      {/* On a phone the tools lie in a row above the canvas, which then has
          the whole width. */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch">
        {/* Tool rail */}
        {toolRailShown && (
          <ToolRail
            tool={state.tool}
            onToolChange={(tool) => dispatch({ type: "set-tool", tool })}
          />
        )}

        <div className="relative flex flex-col gap-2 flex-1 min-w-0">
          {/* View bar */}
          <ViewBar
            snapEnabled={state.snapEnabled}
            gridVisible={state.gridVisible}
            showSeats={state.showSeats}
            zoom={state.viewport.zoom}
            canUndo={state.undoStack.length > 0}
            canRedo={state.redoStack.length > 0}
            onToggleSnap={() => dispatch({ type: "toggle-snap" })}
            onToggleGrid={() => dispatch({ type: "toggle-grid" })}
            onToggleSeats={() => dispatch({ type: "toggle-seats" })}
            onZoomIn={() => zoomBy(1)}
            onZoomOut={() => zoomBy(-1)}
            onResetView={() => { userInteractedRef.current = true; dispatch({ type: "reset-view" }); }}
            onFitToContent={fitToContent}
            onUndo={undoOne}
            onRedo={redoOne}
            readOnly={!canEditPlan}
            live={readOnly}
          />

          {/* Canvas + floating overlays. SelectionBar and Hint are absolutely
              positioned over the canvas so toggling them never reflows the
              canvas (which would shift the world view on every click). */}
          <div
            ref={canvasWrapRef}
            data-fp-viewport
            tabIndex={0}
            className="relative flex flex-none max-sm:-mx-4 min-h-[480px] [@media(min-width:1024px)_and_(max-width:1366px)_and_(max-height:860px)]:min-h-[300px] outline-none"
            style={{ height: canvasHeight ?? MIN_CANVAS_HEIGHT }}
            onFocus={() => { canvasFocusedRef.current = true; }}
            onBlur={() => { canvasFocusedRef.current = false; }}
            onPointerEnter={() => { pointerOverCanvasRef.current = true; }}
            onPointerLeave={() => { pointerOverCanvasRef.current = false; }}
          >
            <Canvas
              tables={tables}
              resources={placedResources}
              elements={floorPlanElements}
              areas={areas}
              activeAreaId={selectedAreaId}
              tool={state.tool}
              selection={state.selection}
              viewport={state.viewport}
              snapEnabled={state.snapEnabled}
              gridVisible={state.gridVisible}
              gridStep={state.gridStep}
              showSeats={state.showSeats}
              readOnly={!canEditPlan}
              coarse={coarse}
              live={readOnly}
              onSelectionChange={setSelection}
              onViewportChange={setViewport}
              onElementsCommit={commitElements}
              onTableMove={(id, x, y) => { userInteractedRef.current = true; updateTablePosition(id, x, y); }}
              onResourceMove={(id, x, y) => { userInteractedRef.current = true; updateResourcePosition(id, x, y); }}
              // A table dragged into another area changes its area, which
              // is table management.
              onTableAreaChange={canManage ? (tableId, areaId) => saveTable(tableId, { areaId }) : undefined}
              onSnapshot={snapshot}
              onContextRequest={onCanvasContextRequest}
              onTableActivate={onCanvasTableActivate}
              onLabelRequest={requestLabel}
              onLabelEdit={editLabel}
              onNotice={(text) => showNotice({ text, tone: "error" })}
              onHintChange={setHint}
              onViewportSize={onViewportSize}
              spacebarPan={effectiveSpacebarPan}
              tableTimers={tableTimers}
            />

            {/* Floating selection bar */}
            {(canEditPlan || canManage) && (selectedTable || selectedResource || selectedElement) && (
              <div
                data-fp-selection-bar
                className={cn(
                  "absolute left-2 z-30 max-w-[calc(100%-1rem)] rounded-md bg-[var(--color-surface-container-lowest)] px-1.5 py-1 floating",
                  selectionBarAtBottom ? "bottom-8" : "top-2",
                )}
              >
                {selectedTable && (
                  <SelectionBar
                    kind="table"
                    label={selectedTable.name}
                    size={selectedTable.size}
                    onRotate={canEditPlan ? rotateSelectedTable : undefined}
                    onCycleSize={canEditPlan ? cycleSizeSelectedTable : undefined}
                    onEdit={onEditTable && canManage ? () => onEditTable(selectedTable) : undefined}
                    onUnplace={canEditPlan ? () => saveTable(selectedTable.id, { posX: null, posY: null }) : undefined}
                    // Status, area and the rest: what a right click offers.
                    onMore={openSelectionMenu}
                  />
                )}
                {selectedResource && canEditPlan && (
                  <SelectionBar
                    kind="resource"
                    label={selectedResource.name}
                    onRotate={rotateSelectedResource}
                    onUnplace={() => saveResource(selectedResource.id, { posX: null, posY: null })}
                  />
                )}
                {selectedElement && canEditPlan && (
                  <SelectionBar
                    kind="element"
                    label={ELEMENT_LABELS[selectedElement.type]}
                    onRotate={selectedElement.type === "door" ? () => rotateDoor(selectedElement.id) : undefined}
                    onFlip={selectedElement.type === "door" ? () => flipDoor(selectedElement.id) : undefined}
                    onEdit={selectedElement.type === "label" ? () => editLabel(selectedElement.id) : undefined}
                    onMore={
                      selectedElement.type === "wall" || selectedElement.type === "divider" || selectedElement.type === "areaShape"
                        ? openSelectionMenu
                        : undefined
                    }
                    onDelete={() => {
                      snapshot(floorPlanElements);
                      commitElements(floorPlanElements.filter((e) => e.id !== selectedElement.id));
                      dispatch({ type: "set-selection", selection: null });
                    }}
                  />
                )}
              </div>
            )}

            {labelEditor && (
              <LabelEditor
                key={`${labelEditor.id ?? "new"}:${labelEditor.x}:${labelEditor.y}`}
                left={labelEditor.x * state.viewport.zoom + state.viewport.panX}
                top={labelEditor.y * state.viewport.zoom + state.viewport.panY}
                boundsW={vpSize.w}
                boundsH={vpSize.h}
                value={labelEditor.text}
                onChange={(text) => setLabelEditor((cur) => (cur ? { ...cur, text } : cur))}
                onSave={saveLabel}
                onCancel={() => setLabelEditor(null)}
              />
            )}

            {/* Floating hint (top-right, doesn't compete with selection bar) */}
            {hint && (
              <p className="absolute top-2 right-2 z-20 max-w-[60%] text-right text-[11px] pointer-coarse:text-xs leading-snug text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-highest)]/95 backdrop-blur px-2 py-1 rounded-md border border-[var(--color-outline-variant)]/40 pointer-events-none">
                {hint}
              </p>
            )}
          </div>

          {/* Legend */}
          <div className="flex items-center gap-3 text-[11px] text-[var(--color-on-surface-variant)] flex-wrap">
            {/* The tables page has the same dots with their numbers above the plan. */}
            {!readOnly && (Object.entries(STATUS_LABELS) as [keyof typeof STATUS_LABELS, string][]).map(
              ([s, label]) => (
                <span key={s} className="flex items-center gap-1">
                  <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />
                  {label}
                </span>
              ),
            )}
            {readOnly && (
              <>
                <span className="flex items-center gap-1">
                  <span className="font-bold tabular-nums text-[var(--color-status-seated)]">25′</span>
                  Restzeit am Tisch
                </span>
                <span className="flex items-center gap-1">
                  <span className="font-bold tabular-nums text-[var(--color-error)]">+10′</span>
                  Zeit überzogen
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Unplaced tables */}
      {canEditPlan && unplacedTables.length > 0 && (
        <div>
          <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
            Nicht platziert ({unplacedTables.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unplacedTables.map((t) => (
              <button
                key={t.id}
                onClick={() => placeTable(t.id)}
                title="Auf Plan platzieren"
                className="flex items-center gap-2 px-3 py-2 pointer-coarse:min-h-11 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              >
                {t.shape === "round" ? (
                  <div className="w-5 h-5 rounded-full border-2 border-[var(--color-on-surface-variant)] opacity-50 flex-shrink-0" />
                ) : (
                  <div className="w-6 h-4 rounded-sm bg-[var(--color-on-surface-variant)] opacity-40 flex-shrink-0" />
                )}
                <span className="text-xs font-medium text-[var(--color-on-surface)]">{t.name}</span>
                <span className="text-xs text-[var(--color-on-surface-variant)]">
                  {t.minCapacity}–{t.maxCapacity}P
                </span>
                <span className="text-xs text-[var(--color-on-surface-variant)] font-bold">
                  {SIZE_LABELS[t.size ?? "md"]}
                </span>
                <span className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", STATUS_COLORS[t.status].dot)} />
              </button>
            ))}
            {onAddTable && canManage && (
              <button
                onClick={onAddTable}
                className="flex items-center gap-2 px-3 py-2 pointer-coarse:min-h-11 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="text-sm font-medium">Neuer Tisch</span>
              </button>
            )}
          </div>
        </div>
      )}

      {canManage && (!canEditPlan || unplacedTables.length === 0) && onAddTable && (
        <button
          onClick={onAddTable}
          className="self-start flex items-center gap-2 px-3 py-2 pointer-coarse:min-h-11 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="text-sm font-medium">Neuer Tisch</span>
        </button>
      )}

      {/* Unplaced activities */}
      {canEditPlan && unplacedResources.length > 0 && (
        <div>
          <p className="text-sm font-medium text-[var(--color-on-surface-variant)] mb-2">
            Aktivitäten · nicht platziert ({unplacedResources.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unplacedResources.map((r) => (
              <button
                key={r.id}
                onClick={() => placeResource(r.id)}
                title="Auf Plan platzieren"
                className="flex items-center gap-2 px-3 py-2 pointer-coarse:min-h-11 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
              >
                <Gamepad2 className="w-4 h-4 text-[var(--color-on-surface-variant)] flex-shrink-0" />
                <span className="text-xs font-medium text-[var(--color-on-surface)]">{r.name}</span>
                {r.quantity > 1 && (
                  <span className="text-xs text-[var(--color-on-surface-variant)]">{r.quantity}×</span>
                )}
                <span className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", STATUS_COLORS[r.floorStatus ?? "free"].dot)} />
              </button>
            ))}
          </div>
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          key={menuAnchorKey}
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

function nextSize(size: TableSize | undefined): TableSize {
  const sizes: TableSize[] = ["sm", "md", "lg"];
  return sizes[(sizes.indexOf(size ?? "md") + 1) % sizes.length];
}
