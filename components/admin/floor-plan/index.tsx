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
import type { Resource, Table, TableSize, FloorPlanElement } from "@/lib/types";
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

interface FloorPlanViewProps {
  onEditTable?: (table: Table) => void;
  onAddTable?: () => void;
  onSelectTable?: (table: Table | null) => void;
  onSelectResource?: (resource: Resource | null) => void;
  readOnly?: boolean;
}

export function FloorPlanView({
  onEditTable,
  onAddTable,
  onSelectTable,
  onSelectResource,
  readOnly = false,
}: FloorPlanViewProps) {
  const {
    tables,
    resources,
    areas,
    reservations,
    updateTablePosition,
    updateTable,
    updateResource,
    updateResourcePosition,
    floorPlanElements,
    updateFloorPlanElements,
    updateArea,
    modal,
  } = useAdminStore();
  // Global keyboard shortcuts (tools, delete, undo, space-pan) must not fire
  // while an admin modal is open on top of the plan.
  const modalOpen = modal.type !== "none";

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
  const initFitDoneRef = useRef(false);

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
      const timer = getTableTimer(t, reservations, now);
      if (timer) map.set(t.id, timer);
    }
    return map;
  }, [readOnly, tables, reservations, now]);

  // ── Spacebar = temporary Pan ───────────────────────────────────────
  useEffect(() => {
    if (readOnly) return;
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
  }, [spacebarPan, readOnly, modalOpen]);
  // If a modal opens mid-press, don't leave the canvas stuck in pan mode.
  const effectiveSpacebarPan = spacebarPan && !modalOpen;

  // ── Tool keybindings (V/H/W/D/R/A/T/E) ─────────────────────────────
  useEffect(() => {
    if (readOnly) return;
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
        r: "door",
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
  }, [dispatch, readOnly, modalOpen]);

  // ── Undo/redo (Ctrl+Z / Ctrl+Shift+Z) ──────────────────────────────
  useEffect(() => {
    if (readOnly) return;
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
  }, [state.undoStack, state.redoStack, floorPlanElements, dispatch, commitElements, readOnly, modalOpen]);

  // ── Delete / Backspace ─────────────────────────────────────────────
  useEffect(() => {
    if (readOnly) return;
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
        updateTable(sel.id, { posX: null, posY: null });
      } else if (sel.kind === "resource") {
        // Don't delete the activity; just unplace it.
        updateResource(sel.id, { posX: null, posY: null });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.selection, floorPlanElements, snapshot, commitElements, dispatch, updateTable, updateResource, readOnly, modalOpen]);

  // ── Initial auto-fit ───────────────────────────────────────────────
  // Once the viewport is sized: if there's content, fit to it; otherwise
  // set a sensible default zoom (initial state is zoom=1 which makes a
  // 100-unit world a tiny patch in the corner). Re-evaluates while
  // userInteractedRef is false, so late-arriving data still triggers a fit.
  useEffect(() => {
    if (initFitDoneRef.current) return;
    if (vpSize.w === 0 || vpSize.h === 0) return;
    if (userInteractedRef.current) {
      initFitDoneRef.current = true;
      return;
    }

    const bounds = contentBounds(placedTables, floorPlanElements, getTableDims);
    const hasContent = bounds && (bounds.maxX - bounds.minX >= 1 || bounds.maxY - bounds.minY >= 1);

    if (hasContent) {
      initFitDoneRef.current = true;
      dispatch({ type: "fit-to", bounds, viewportW: vpSize.w, viewportH: vpSize.h });
    } else {
      // Tentative default while we wait for content. Don't set initFitDoneRef
      // so the effect re-runs and fits when content arrives. Only override
      // if the viewport is still at its initial state (BASELINE_ZOOM, no pan).
      const v = state.viewport;
      if (v.zoom === BASELINE_ZOOM && v.panX === 0 && v.panY === 0) {
        dispatch({
          type: "set-viewport",
          viewport: { zoom: BASELINE_ZOOM, panX: vpSize.w / 2, panY: vpSize.h / 3 },
        });
      }
    }
  }, [vpSize, placedTables, floorPlanElements, state.viewport, dispatch]);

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

  const rotateSelectedTable = useCallback(async () => {
    if (!selectedTable) return;
    await updateTable(selectedTable.id, {
      rotation: ((selectedTable.rotation ?? 0) + 90) % 360,
    });
  }, [selectedTable, updateTable]);

  const cycleSizeSelectedTable = useCallback(async () => {
    if (!selectedTable) return;
    const sizes: TableSize[] = ["sm", "md", "lg"];
    const idx = sizes.indexOf(selectedTable.size ?? "md");
    const next = sizes[(idx + 1) % sizes.length];
    await updateTable(selectedTable.id, { size: next });
  }, [selectedTable, updateTable]);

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

  const rotateSelectedResource = useCallback(async () => {
    if (!selectedResource) return;
    await updateResource(selectedResource.id, {
      rotation: ((selectedResource.rotation ?? 0) + 90) % 360,
    });
  }, [selectedResource, updateResource]);

  // ── Context menu builders ──────────────────────────────────────────
  const buildTableMenu = useCallback(
    (id: string): MenuItem[] => {
      const t = tables.find((x) => x.id === id);
      if (!t) return [];
      const items: MenuItem[] = [
        { kind: "header", label: t.name },
      ];
      if (onEditTable) {
        items.push({
          kind: "item",
          label: "Bearbeiten",
          icon: <Pencil className="w-3.5 h-3.5" />,
          onClick: () => onEditTable(t),
        });
      }
      items.push(
        { kind: "item", label: "Drehen 90°", icon: <RotateCw className="w-3.5 h-3.5" />, onClick: () => updateTable(id, { rotation: ((t.rotation ?? 0) + 90) % 360 }) },
        { kind: "item", label: `Größe → ${SIZE_LABELS[(["sm","md","lg"] as TableSize[])[((["sm","md","lg"] as TableSize[]).indexOf(t.size ?? "md") + 1) % 3]]}`, onClick: () => cycleSizeSelectedTable() },
        {
          kind: "submenu",
          label: "Status ändern",
          items: (Object.entries(STATUS_LABELS) as [keyof typeof STATUS_LABELS, string][]).map(([s, label]) => ({
            kind: "item",
            label,
            icon: <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />,
            onClick: () => updateTable(id, { status: s }),
          })),
        },
        {
          kind: "submenu",
          label: "Bereich",
          items: [
            { kind: "item", label: "Kein Bereich", onClick: () => updateTable(id, { areaId: null }) },
            ...areas.map<MenuItem>((a) => ({
              kind: "item",
              label: a.name,
              icon: a.color ? <span className="w-2 h-2 rounded-full" style={{ background: a.color }} /> : undefined,
              onClick: () => updateTable(id, { areaId: a.id }),
            })),
          ],
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Vom Plan entfernen",
          icon: <Move className="w-3.5 h-3.5" />,
          onClick: () => updateTable(id, { posX: null, posY: null }),
        },
      );
      return items;
    },
    [tables, areas, onEditTable, updateTable, cycleSizeSelectedTable],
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
          onClick: () => updateResource(id, { rotation: ((r.rotation ?? 0) + 90) % 360 }),
        },
        { kind: "separator" },
        {
          kind: "item",
          label: "Vom Plan entfernen",
          icon: <Move className="w-3.5 h-3.5" />,
          onClick: () => updateResource(id, { posX: null, posY: null }),
        },
      ];
    },
    [resources, updateResource],
  );

  const buildElementMenu = useCallback(
    (id: string, segmentIndex?: number): MenuItem[] => {
      const el = floorPlanElements.find((e) => e.id === id);
      if (!el) return [];
      const items: MenuItem[] = [];
      if (el.type === "wall") {
        items.push(
          { kind: "header", label: "Wand" },
          { kind: "item", label: "→ Trennlinie", icon: <ArrowRightLeft className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "wall" ? { id: e.id, type: "divider" as const, points: e.points } : e)) },
        );
      } else if (el.type === "divider") {
        items.push(
          { kind: "header", label: "Trennlinie" },
          { kind: "item", label: "→ Wand", icon: <ArrowRightLeft className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "divider" ? { id: e.id, type: "wall" as const, points: e.points } : e)) },
        );
      } else if (el.type === "door") {
        items.push(
          { kind: "header", label: "Tür" },
          { kind: "item", label: "Drehen 90°", icon: <RotateCw className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "door" ? { ...e, angle: (e.angle + 90) % 360 } : e)) },
          { kind: "item", label: "Spiegeln", icon: <FlipHorizontal className="w-3.5 h-3.5" />, onClick: () => commitElements(floorPlanElements.map((e) => e.id === id && e.type === "door" ? { ...e, flipped: !e.flipped } : e)) },
        );
      } else if (el.type === "label") {
        items.push(
          { kind: "header", label: "Beschriftung" },
          {
            kind: "item",
            label: "Text bearbeiten",
            icon: <Pencil className="w-3.5 h-3.5" />,
            onClick: () => {
              const labelEl = floorPlanElements.find((e) => e.id === id);
              if (!labelEl || labelEl.type !== "label") return;
              const next = window.prompt("Text:", labelEl.text);
              if (next == null) return;
              commitElements(floorPlanElements.map((e) => e.id === id && e.type === "label" ? { ...e, text: next } : e));
            },
          },
        );
      } else if (el.type === "areaShape") {
        const area = areas.find((a) => a.id === el.areaId);
        items.push(
          { kind: "header", label: `Bereich: ${area?.name ?? "?"}` },
          {
            kind: "submenu",
            label: "Farbe",
            icon: <Palette className="w-3.5 h-3.5" />,
            items: AREA_COLOR_PALETTE.map((c) => ({
              kind: "item",
              label: c,
              icon: <span className="w-3 h-3 rounded-sm" style={{ background: c }} />,
              onClick: () => {
                if (area) updateArea(area.id, { color: c });
              },
            })),
          },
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
    [floorPlanElements, areas, commitElements, snapshot, dispatch, updateArea],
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
      return [
        { kind: "header", label: `Hier (${formatCoord(worldX)}, ${formatCoord(worldY)})` },
        { kind: "item", label: "Wand starten", onClick: () => dispatch({ type: "set-tool", tool: "wall" }) },
        { kind: "item", label: "Bereich starten", onClick: () => dispatch({ type: "set-tool", tool: "area" }) },
        { kind: "item", label: "Beschriftung hinzufügen", onClick: () => dispatch({ type: "set-tool", tool: "label" }) },
        { kind: "separator" },
        ...(onAddTable
          ? [{ kind: "item" as const, label: "Neuer Tisch", icon: <Plus className="w-3.5 h-3.5" />, onClick: onAddTable }]
          : []),
      ];
    },
    [dispatch, onAddTable],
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
      if (readOnly) {
        if (target.kind === "table") {
          // read-only: only show "details"
          setContextMenu({
            x: clientX,
            y: clientY,
            items: [
              { kind: "header", label: tables.find((t) => t.id === target.id)?.name ?? "" },
            ],
          });
        } else if (target.kind === "resource") {
          setContextMenu({
            x: clientX,
            y: clientY,
            items: [
              { kind: "header", label: resources.find((r) => r.id === target.id)?.name ?? "" },
            ],
          });
        }
        return;
      }
      let items: MenuItem[] = [];
      if (target.kind === "table") items = buildTableMenu(target.id);
      else if (target.kind === "resource") items = buildResourceMenu(target.id);
      else if (target.kind === "element") items = buildElementMenu(target.id, target.segmentIndex);
      else if (target.kind === "vertex") items = buildVertexMenu(target.elementId, target.index);
      else items = buildEmptyMenu(target.worldX, target.worldY);
      if (items.length > 0) setContextMenu({ x: clientX, y: clientY, items });
    },
    [readOnly, tables, resources, buildTableMenu, buildResourceMenu, buildElementMenu, buildVertexMenu, buildEmptyMenu],
  );

  const onCanvasTableActivate = useCallback(
    (t: Table) => {
      if (onEditTable) onEditTable(t);
    },
    [onEditTable],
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
    () => [{ id: "all", name: "Alle", color: null as string | null }, ...areas.map((a) => ({ id: a.id, name: a.name, color: a.color }))],
    [areas],
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Area tabs (also acts as a 'focus' filter — non-active tables dim) */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {areaOptions.map((a) => (
          <button
            key={a.id}
            onClick={() => { setSelectedAreaId(a.id); setSelection(null); }}
            className={cn(
              "flex items-center gap-1.5 px-3 h-7 rounded-full text-xs font-bold uppercase tracking-[0.04em] transition-colors",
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

      <div className="flex gap-3 items-stretch">
        {/* Tool rail */}
        {!readOnly && (
          <ToolRail
            tool={state.tool}
            onToolChange={(tool) => dispatch({ type: "set-tool", tool })}
          />
        )}

        <div className="flex flex-col gap-2 flex-1 min-w-0">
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
            onResetView={() => dispatch({ type: "reset-view" })}
            onFitToContent={fitToContent}
            onUndo={undoOne}
            onRedo={redoOne}
            readOnly={readOnly}
          />

          {/* Canvas + floating overlays. SelectionBar and Hint are absolutely
              positioned over the canvas so toggling them never reflows the
              canvas (which would shift the world view on every click). */}
          <div
            data-fp-viewport
            tabIndex={0}
            className="relative flex flex-1 min-h-[480px] outline-none"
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
              readOnly={readOnly}
              onSelectionChange={setSelection}
              onViewportChange={setViewport}
              onElementsCommit={commitElements}
              onTableMove={(id, x, y) => { userInteractedRef.current = true; updateTablePosition(id, x, y); }}
              onResourceMove={(id, x, y) => { userInteractedRef.current = true; updateResourcePosition(id, x, y); }}
              onTableAreaChange={(tableId, areaId) => updateTable(tableId, { areaId })}
              onSnapshot={snapshot}
              onContextRequest={onCanvasContextRequest}
              onTableActivate={onCanvasTableActivate}
              onHintChange={setHint}
              onViewportSize={onViewportSize}
              spacebarPan={effectiveSpacebarPan}
              tableTimers={tableTimers}
            />

            {/* Floating selection bar */}
            {!readOnly && (selectedTable || selectedResource || selectedElement) && (
              <div className="absolute top-2 left-2 z-30 rounded-md bg-[var(--color-surface-container-highest)]/95 backdrop-blur px-1.5 py-1 shadow border border-[var(--color-outline-variant)]/40">
                {selectedTable && (
                  <SelectionBar
                    kind="table"
                    size={selectedTable.size}
                    onRotate={rotateSelectedTable}
                    onCycleSize={cycleSizeSelectedTable}
                    onEdit={onEditTable ? () => onEditTable(selectedTable) : undefined}
                    onUnplace={() => updateTable(selectedTable.id, { posX: null, posY: null })}
                  />
                )}
                {selectedResource && (
                  <SelectionBar
                    kind="resource"
                    onRotate={rotateSelectedResource}
                    onUnplace={() => updateResource(selectedResource.id, { posX: null, posY: null })}
                  />
                )}
                {selectedElement && (
                  <SelectionBar
                    kind="element"
                    onDelete={() => {
                      snapshot(floorPlanElements);
                      commitElements(floorPlanElements.filter((e) => e.id !== selectedElement.id));
                      dispatch({ type: "set-selection", selection: null });
                    }}
                  />
                )}
              </div>
            )}

            {/* Floating hint (top-right, doesn't compete with selection bar) */}
            {hint && (
              <p className="absolute top-2 right-2 z-30 max-w-[60%] text-right text-[11px] leading-snug text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-highest)]/95 backdrop-blur px-2 py-1 rounded-md border border-[var(--color-outline-variant)]/40">
                {hint}
              </p>
            )}
          </div>

          {/* Legend */}
          <div className="flex items-center gap-3 text-[11px] text-[var(--color-on-surface-variant)] flex-wrap">
            {(Object.entries(STATUS_LABELS) as [keyof typeof STATUS_LABELS, string][]).map(
              ([s, label]) => (
                <span key={s} className="flex items-center gap-1">
                  <span className={cn("w-2 h-2 rounded-full", STATUS_COLORS[s].dot)} />
                  {label}
                </span>
              ),
            )}
          </div>
        </div>
      </div>

      {/* Unplaced tables */}
      {!readOnly && unplacedTables.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
            Nicht platziert ({unplacedTables.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unplacedTables.map((t) => (
              <button
                key={t.id}
                onClick={() => placeTable(t.id)}
                title="Auf Plan platzieren"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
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
            {onAddTable && (
              <button
                onClick={onAddTable}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="text-xs font-bold uppercase tracking-[0.05em]">Neuer Tisch</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!readOnly && unplacedTables.length === 0 && onAddTable && (
        <button
          onClick={onAddTable}
          className="self-start flex items-center gap-2 px-3 py-2 rounded-lg border-2 border-dashed border-[var(--color-outline-variant)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] text-[var(--color-on-surface-variant)] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="text-xs font-bold uppercase tracking-[0.05em]">Neuer Tisch</span>
        </button>
      )}

      {/* Unplaced activities */}
      {!readOnly && unplacedResources.length > 0 && (
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
            Aktivitäten · nicht platziert ({unplacedResources.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unplacedResources.map((r) => (
              <button
                key={r.id}
                onClick={() => placeResource(r.id)}
                title="Auf Plan platzieren"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-container-high)]"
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
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

