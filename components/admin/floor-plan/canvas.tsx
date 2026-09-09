"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FloorPlanElement, FloorPoint, Resource, Table, Area } from "@/lib/types";
import {
  GridLayer,
  AreaShapeLayer,
  WallLayer,
  DoorLayer,
  LabelLayer,
  CombinationLayer,
  TableLayer,
  ActivityLayer,
  DraftPolylineLayer,
} from "./render-layers";
import {
  hitTestElement,
  snapValue,
  snapPoint,
  pointInPolygon,
  constrainAngle,
  projectOnPolyline,
  splitPolylineAtSegment,
} from "./geometry";
import { getTableDims, getResourceDims } from "./table-dims";
import type { Selection, Tool, Viewport } from "./types";
import { MIN_ZOOM, MAX_ZOOM, ZOOM_RATIO, formatCoord, zoomToDisplayPercent } from "./types";
import type { TableTimer } from "./table-timer";

export type CanvasProps = {
  tables: Table[];
  resources: Resource[];
  elements: FloorPlanElement[];
  areas: Area[];
  activeAreaId: string | "all";
  tool: Tool;
  selection: Selection;
  viewport: Viewport;
  snapEnabled: boolean;
  gridVisible: boolean;
  gridStep: number;
  showSeats: boolean;
  readOnly: boolean;
  // Selection / mutations
  onSelectionChange: (s: Selection) => void;
  onViewportChange: (v: Viewport) => void;
  onElementsCommit: (next: FloorPlanElement[]) => void;
  onTableMove: (id: string, x: number, y: number) => void;
  onResourceMove: (id: string, x: number, y: number) => void;
  onTableAreaChange?: (tableId: string, areaId: string | null) => void;
  onSnapshot: (previous: FloorPlanElement[]) => void;
  // Right-click + double-click
  onContextRequest: (
    clientX: number,
    clientY: number,
    target:
      | { kind: "table"; id: string }
      | { kind: "resource"; id: string }
      | { kind: "element"; id: string; segmentIndex?: number }
      | { kind: "vertex"; elementId: string; index: number }
      | { kind: "empty"; worldX: number; worldY: number },
  ) => void;
  onTableActivate?: (table: Table) => void;
  onLabelEdit?: (id: string) => void;
  // Hint pipe-out for the status strip
  onHintChange?: (hint: string | null) => void;
  // Viewport size pipe-out so the host can do fit-to-content / zoom-around-center.
  onViewportSize?: (w: number, h: number) => void;
  // Pan tool toggle (e.g. while spacebar held)
  spacebarPan: boolean;
  // Live per-table countdowns (occupied slot remaining / reservation arrival).
  tableTimers?: Map<string, TableTimer>;
};

type DragKind =
  | { kind: "none" }
  | { kind: "pan"; sx: number; sy: number; sPanX: number; sPanY: number; lastPanX?: number; lastPanY?: number }
  | {
      kind: "table";
      tableId: string;
      sx: number;
      sy: number;
      sPosX: number;
      sPosY: number;
      lastX?: number;
      lastY?: number;
    }
  | {
      kind: "resource";
      resourceId: string;
      sx: number;
      sy: number;
      sPosX: number;
      sPosY: number;
      lastX?: number;
      lastY?: number;
    }
  | {
      kind: "vertex";
      elementId: string;
      index: number;
      /** Elements as they were at drag start — the draft is derived from these. */
      base: FloorPlanElement[];
      /** Latest in-flight draft; committed once on pointer-up. */
      lastElements?: FloorPlanElement[];
      movedSnapshot?: boolean;
    }
  | {
      kind: "elementMove";
      elementId: string;
      sx: number;
      sy: number;
      sX: number;
      sY: number;
      base: FloorPlanElement[];
      lastElements?: FloorPlanElement[];
      movedSnapshot?: boolean;
    };

export function Canvas(props: CanvasProps) {
  const {
    tables, resources, elements, areas, activeAreaId,
    tool, selection, viewport,
    snapEnabled, gridVisible, gridStep, showSeats,
    readOnly,
    onSelectionChange, onViewportChange, onElementsCommit,
    onTableMove, onResourceMove, onTableAreaChange, onSnapshot,
    onContextRequest, onTableActivate, onLabelEdit,
    onHintChange, onViewportSize, spacebarPan,
    tableTimers,
  } = props;

  const viewportRef = useRef<HTMLDivElement>(null);
  // Refs to layers that need to follow the pan/zoom transform. During a pan
  // drag (or rAF-coalesced wheel events) we write directly to their attrs —
  // bypassing React — so dragging stays at 60 fps regardless of how many
  // tables/walls are on the canvas. We commit to React state on pointer-up
  // / wheel-idle.
  const transformLayerRef = useRef<HTMLDivElement>(null);
  const tableLayerRef = useRef<HTMLDivElement>(null);
  const activityLayerRef = useRef<HTMLDivElement>(null);
  const gridSvgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Helper: imperatively reposition the three pan-following layers.
  const applyLiveTransforms = useCallback((panX: number, panY: number) => {
    if (transformLayerRef.current) {
      // Zoom unchanged here, so reuse the current scale from React state.
      transformLayerRef.current.style.transform = `translate(${panX}px, ${panY}px) scale(${viewport.zoom})`;
    }
    if (tableLayerRef.current) {
      tableLayerRef.current.style.transform = `translate(${panX}px, ${panY}px)`;
    }
    if (activityLayerRef.current) {
      activityLayerRef.current.style.transform = `translate(${panX}px, ${panY}px)`;
    }
    if (gridSvgRef.current && size.w > 0 && size.h > 0 && viewport.zoom > 0) {
      const wx = -panX / viewport.zoom;
      const wy = -panY / viewport.zoom;
      const ww = size.w / viewport.zoom;
      const wh = size.h / viewport.zoom;
      gridSvgRef.current.setAttribute("viewBox", `${wx} ${wy} ${ww} ${wh}`);
    }
  }, [viewport.zoom, size.w, size.h]);

  // Cursor in world coords (for status strip + draft preview).
  // We keep the latest value in a ref and only push to React state on rAF
  // so each pointermove doesn't re-render the whole canvas.
  const [cursorWorld, setCursorWorldState] = useState<FloorPoint | null>(null);
  const cursorWorldRef = useRef<FloorPoint | null>(null);
  const cursorRafRef = useRef<number | null>(null);
  const setCursorWorld = useCallback((p: FloorPoint | null) => {
    cursorWorldRef.current = p;
    if (cursorRafRef.current != null) return;
    cursorRafRef.current = requestAnimationFrame(() => {
      cursorRafRef.current = null;
      setCursorWorldState(cursorWorldRef.current);
    });
  }, []);
  useEffect(() => () => {
    if (cursorRafRef.current != null) cancelAnimationFrame(cursorRafRef.current);
  }, []);

  // Draft polyline (wall/divider/area).
  // We keep both state (for re-render) and a ref (for synchronous reads
  // inside rapid pointer events — double-clicks fire two pointerdowns
  // in the same frame and would otherwise read stale state).
  const [draft, setDraftState] = useState<FloorPoint[]>([]);
  const draftRef = useRef<FloorPoint[]>([]);
  const setDraft = useCallback(
    (next: FloorPoint[] | ((prev: FloorPoint[]) => FloorPoint[])) => {
      const value = typeof next === "function" ? next(draftRef.current) : next;
      draftRef.current = value;
      setDraftState(value);
    },
    [],
  );
  const draftType: "wall" | "divider" | "area" | null =
    tool === "wall" || tool === "divider" || tool === "area" ? tool : null;

  // Click-time tracking for reliable double-click detection (more robust
  // than e.detail on pointerdown — that's 0/undefined for some pointer
  // sources and React event types).
  const lastClickAtRef = useRef(0);
  const lastClickPosRef = useRef<FloorPoint | null>(null);

  // Drag state lives in a ref so we don't re-render per pointer move.
  const dragRef = useRef<DragKind>({ kind: "none" });
  const didMoveRef = useRef(false);

  // In-flight element draft for vertex / door / label drags. While non-null
  // the element layers render from it instead of `elements`, so the store
  // (and the restaurant PUT behind it) is only touched once, on pointer-up.
  const [dragElements, setDragElements] = useState<FloorPlanElement[] | null>(null);
  const renderElements = dragElements ?? elements;

  // Resize observer.
  // We deliberately do NOT depend on onViewportSize (parents often pass an
  // inline closure → new ref every render). And we use functional setSize
  // so identical width/height don't churn the state object — that combo
  // would otherwise create an infinite resize→render→reattach loop.
  const onViewportSizeRef = useRef(onViewportSize);
  useEffect(() => { onViewportSizeRef.current = onViewportSize; }, [onViewportSize]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      onViewportSizeRef.current?.(w, h);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  // ── Coordinate conversion ─────────────────────────────────────────
  const screenToWorld = useCallback(
    (clientX: number, clientY: number): FloorPoint => {
      const el = viewportRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      return {
        x: (clientX - rect.left - viewport.panX) / viewport.zoom,
        y: (clientY - rect.top - viewport.panY) / viewport.zoom,
      };
    },
    [viewport],
  );

  // Visible world rect (for grid pattern)
  const worldRect = useMemo(() => {
    const w = size.w / viewport.zoom;
    const h = size.h / viewport.zoom;
    return {
      x: -viewport.panX / viewport.zoom,
      y: -viewport.panY / viewport.zoom,
      w,
      h,
    };
  }, [size, viewport]);

  // ── Wheel: zoom (Ctrl/Meta) or pan ────────────────────────────────
  // Wheel events fire at 60+ Hz on trackpads. Doing a React state update per
  // event re-renders every layer and tanks framerate. Instead we accumulate
  // deltas in a ref and flush once per animation frame.
  const wheelAccRef = useRef({ zoomFactor: 1, panDX: 0, panDY: 0, cx: 0, cy: 0 });
  const wheelRafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    function flush() {
      wheelRafRef.current = null;
      const acc = wheelAccRef.current;
      wheelAccRef.current = { zoomFactor: 1, panDX: 0, panDY: 0, cx: acc.cx, cy: acc.cy };

      let nz = viewport.zoom;
      let nx = viewport.panX;
      let ny = viewport.panY;

      if (acc.zoomFactor !== 1) {
        nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewport.zoom * acc.zoomFactor));
        const scale = nz / viewport.zoom;
        nx = acc.cx - (acc.cx - viewport.panX) * scale;
        ny = acc.cy - (acc.cy - viewport.panY) * scale;
      }

      nx -= acc.panDX;
      ny -= acc.panDY;

      if (nz === viewport.zoom && nx === viewport.panX && ny === viewport.panY) return;
      onViewportChange({ zoom: nz, panX: nx, panY: ny });
    }

    function onWheel(e: WheelEvent) {
      e.preventDefault();
      const rect = el!.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const acc = wheelAccRef.current;
      const zoomMode = e.ctrlKey || e.metaKey || (Math.abs(e.deltaY) > 30 && e.deltaX === 0 && !e.shiftKey);
      if (zoomMode) {
        // Continuous zoom: each event contributes a multiplicative factor.
        // deltaY ≈ 100 = one mouse-wheel tick. Trackpad pinch fires many
        // tiny deltas which combine into the same total factor.
        const intensity = Math.max(-2, Math.min(2, -e.deltaY / 100));
        acc.zoomFactor *= Math.pow(ZOOM_RATIO, intensity);
        acc.cx = cx;
        acc.cy = cy;
      } else {
        // Two-finger trackpad scroll = pan
        acc.panDX += e.deltaX;
        acc.panDY += e.deltaY;
      }
      if (wheelRafRef.current == null) {
        wheelRafRef.current = requestAnimationFrame(flush);
      }
    }

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (wheelRafRef.current != null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
    };
  }, [viewport, onViewportChange]);

  // ── Finish/cancel draft (declared before pointer handlers reference it) ─
  const finishDraft = useCallback(
    (points: FloorPoint[]) => {
      if (points.length < 2) {
        setDraft([]);
        return;
      }
      if (!draftType) {
        setDraft([]);
        return;
      }
      const id = cryptoRandom();
      let newEl: FloorPlanElement;
      if (draftType === "area") {
        if (points.length < 3) { setDraft([]); return; }
        const areaId = areas[0]?.id;
        if (!areaId) {
          window.alert("Bitte zuerst einen Bereich anlegen, bevor du seine Form zeichnest.");
          setDraft([]);
          return;
        }
        newEl = { id, type: "areaShape", areaId, points: points.slice() };
      } else {
        newEl = { id, type: draftType, points: points.slice() };
      }
      onSnapshot(elements);
      onElementsCommit([...elements, newEl]);
      onSelectionChange({ kind: "element", id });
      setDraft([]);
    },
    [draftType, areas, elements, onElementsCommit, onSelectionChange, onSnapshot, setDraft],
  );

  // ── Pointer down on viewport ──────────────────────────────────────
  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button === 2) return; // right-click handled in onContextMenu
      const isPanTool = tool === "pan" || spacebarPan || e.button === 1;
      const world = screenToWorld(e.clientX, e.clientY);
      didMoveRef.current = false;

      // Middle-click or Pan tool → pan
      if (isPanTool && e.button !== 2) {
        if (e.button === 1) e.preventDefault();
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: "pan",
          sx: e.clientX,
          sy: e.clientY,
          sPanX: viewport.panX,
          sPanY: viewport.panY,
        };
        return;
      }

      // Hit test elements / tables / resources under cursor.
      // Resources render above tables, so test them first.
      const resourceHit = hitResource(world, resources);
      const tablesHit = hitTable(world, tables);
      const elementHit = hitTestElement(world, elements, 1.0 / viewport.zoom + 0.6);

      // Tool-specific behavior
      if (tool === "select") {
        if (resourceHit && !readOnly) {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          onSelectionChange({ kind: "resource", id: resourceHit.id });
          dragRef.current = {
            kind: "resource",
            resourceId: resourceHit.id,
            sx: e.clientX,
            sy: e.clientY,
            sPosX: resourceHit.posX!,
            sPosY: resourceHit.posY!,
          };
          return;
        }
        if (tablesHit && !readOnly) {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          onSelectionChange({ kind: "table", id: tablesHit.id });
          dragRef.current = {
            kind: "table",
            tableId: tablesHit.id,
            sx: e.clientX,
            sy: e.clientY,
            sPosX: tablesHit.posX!,
            sPosY: tablesHit.posY!,
          };
          return;
        }
        if (elementHit) {
          if (elementHit.kind === "vertex" && !readOnly) {
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
            onSelectionChange({ kind: "element", id: elementHit.elementId });
            dragRef.current = {
              kind: "vertex",
              elementId: elementHit.elementId,
              index: elementHit.index,
              base: elements,
            };
            return;
          }
          if (elementHit.kind === "element") {
            onSelectionChange({ kind: "element", id: elementHit.id });
            // Point-based elements (doors, labels) drag to reposition, like
            // tables. Walls/dividers/areas are repositioned via their vertices.
            const target = elements.find((el) => el.id === elementHit.id);
            if (!readOnly && target && (target.type === "door" || target.type === "label")) {
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              dragRef.current = {
                kind: "elementMove",
                elementId: target.id,
                sx: e.clientX,
                sy: e.clientY,
                sX: target.x,
                sY: target.y,
                base: elements,
              };
            }
            return;
          }
        }
        // Empty space → start pan (matches Figma muscle memory)
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        onSelectionChange(null);
        dragRef.current = {
          kind: "pan",
          sx: e.clientX,
          sy: e.clientY,
          sPanX: viewport.panX,
          sPanY: viewport.panY,
        };
        return;
      }

      if (readOnly) return;

      if (tool === "eraser") {
        if (tablesHit) {
          // Tables aren't deleted via eraser — only floor-plan elements are.
          return;
        }
        if (!elementHit || elementHit.kind !== "element") return;
        const target = elements.find((el) => el.id === elementHit.id);
        if (!target) return;
        onSnapshot(elements);
        // Walls / dividers: erase ONE segment at a time. If the click hits a
        // middle segment of a multi-segment wall, the wall splits into two.
        // If only one segment remains and we erase it, the whole element is
        // removed. Area-shapes and points (door/label) erase as a whole.
        if (target.type === "wall" || target.type === "divider") {
          const proj = projectOnPolyline(world, target.points);
          if (!proj) {
            onElementsCommit(elements.filter((el) => el.id !== target.id));
            return;
          }
          const pieces = splitPolylineAtSegment(target.points, proj.segment);
          const next: typeof elements = [];
          for (const el of elements) {
            if (el.id !== target.id) {
              next.push(el);
              continue;
            }
            for (const pts of pieces) {
              next.push({ ...target, id: cryptoRandom(), points: pts });
            }
          }
          onElementsCommit(next);
          return;
        }
        onElementsCommit(elements.filter((el) => el.id !== target.id));
        return;
      }

      if (tool === "wall" || tool === "divider" || tool === "area") {
        const current = draftRef.current;
        const constrainShift = e.shiftKey && current.length > 0;
        const lastPt = constrainShift ? current[current.length - 1] : null;
        let p = snapPoint(world, gridStep, snapEnabled);
        if (lastPt) p = snapPoint(constrainAngle(lastPt, p), gridStep, snapEnabled);

        // Detect double-click via timing: two clicks within 350ms at nearly
        // the same world position. The first one already added a point, so
        // we finish using the *current* draft (don't add a duplicate).
        const now = Date.now();
        const lastAt = lastClickAtRef.current;
        const lastPos = lastClickPosRef.current;
        const isDouble =
          lastPos != null &&
          now - lastAt < 350 &&
          Math.hypot(p.x - lastPos.x, p.y - lastPos.y) < Math.max(1.5 / viewport.zoom, 1);
        lastClickAtRef.current = now;
        lastClickPosRef.current = p;

        const minPts = tool === "area" ? 3 : 2;
        if (isDouble && current.length >= minPts) {
          finishDraft(current);
          return;
        }

        // Click on first vertex of an in-progress area → close.
        if (
          tool === "area" &&
          current.length >= 2 &&
          Math.hypot(p.x - current[0].x, p.y - current[0].y) < Math.max(1.5 / viewport.zoom, 1)
        ) {
          finishDraft(current);
          return;
        }

        setDraft([...current, p]);
        return;
      }

      if (tool === "door") {
        const p = snapPoint(world, gridStep, snapEnabled);
        const newDoor: FloorPlanElement = {
          id: cryptoRandom(),
          type: "door",
          x: p.x,
          y: p.y,
          width: 4,
          angle: 0,
        };
        onSnapshot(elements);
        onElementsCommit([...elements, newDoor]);
        onSelectionChange({ kind: "element", id: newDoor.id });
        return;
      }

      if (tool === "label") {
        const p = snapPoint(world, gridStep, snapEnabled);
        const text = window.prompt("Beschriftung:", "");
        if (text === null || text.trim() === "") return;
        const newLabel: FloorPlanElement = {
          id: cryptoRandom(),
          type: "label",
          x: p.x,
          y: p.y,
          text: text.trim(),
        };
        onSnapshot(elements);
        onElementsCommit([...elements, newLabel]);
        onSelectionChange({ kind: "element", id: newLabel.id });
        return;
      }
    },
    [
      tool, spacebarPan, readOnly, screenToWorld, tables, resources, elements, viewport,
      gridStep, snapEnabled, finishDraft, setDraft,
      onSelectionChange, onSnapshot, onElementsCommit,
    ],
  );

  // ── Pointer move on viewport ──────────────────────────────────────
  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const world = screenToWorld(e.clientX, e.clientY);
      setCursorWorld(world);

      const drag = dragRef.current;
      if (drag.kind === "none") return;

      if (drag.kind === "pan") {
        const dx = e.clientX - drag.sx;
        const dy = e.clientY - drag.sy;
        if (!didMoveRef.current && Math.abs(dx) + Math.abs(dy) > 3) didMoveRef.current = true;
        if (!didMoveRef.current) return;
        const newPanX = drag.sPanX + dx;
        const newPanY = drag.sPanY + dy;
        drag.lastPanX = newPanX;
        drag.lastPanY = newPanY;
        // Imperative DOM update — world layer + table layer + grid all follow.
        // No React re-render until pointerup.
        applyLiveTransforms(newPanX, newPanY);
        return;
      }

      if (drag.kind === "table") {
        const dx = e.clientX - drag.sx;
        const dy = e.clientY - drag.sy;
        if (!didMoveRef.current && Math.abs(dx) + Math.abs(dy) > 3) didMoveRef.current = true;
        if (!didMoveRef.current) return;
        const table = tables.find((t) => t.id === drag.tableId);
        if (!table) return;
        const dxW = dx / viewport.zoom;
        const dyW = dy / viewport.zoom;
        // Clamp only to the wide persistable range so tokens move freely; the
        // server accepts [-500, 500] and stops a runaway PUT going out of range.
        const nx = clampCoord(snapValue(drag.sPosX + dxW, gridStep, snapEnabled));
        const ny = clampCoord(snapValue(drag.sPosY + dyW, gridStep, snapEnabled));
        // Live DOM nudge for smoothness
        const node = viewportRef.current?.querySelector<HTMLElement>(`[data-table-id="${drag.tableId}"]`);
        if (node) {
          node.style.left = `${nx * viewport.zoom}px`;
          node.style.top = `${ny * viewport.zoom}px`;
        }
        drag.lastX = nx;
        drag.lastY = ny;
        return;
      }

      if (drag.kind === "resource") {
        const dx = e.clientX - drag.sx;
        const dy = e.clientY - drag.sy;
        if (!didMoveRef.current && Math.abs(dx) + Math.abs(dy) > 3) didMoveRef.current = true;
        if (!didMoveRef.current) return;
        const dxW = dx / viewport.zoom;
        const dyW = dy / viewport.zoom;
        const nx = clampCoord(snapValue(drag.sPosX + dxW, gridStep, snapEnabled));
        const ny = clampCoord(snapValue(drag.sPosY + dyW, gridStep, snapEnabled));
        const node = viewportRef.current?.querySelector<HTMLElement>(`[data-resource-id="${drag.resourceId}"]`);
        if (node) {
          node.style.left = `${nx * viewport.zoom}px`;
          node.style.top = `${ny * viewport.zoom}px`;
        }
        drag.lastX = nx;
        drag.lastY = ny;
        return;
      }

      if (drag.kind === "elementMove") {
        const dx = e.clientX - drag.sx;
        const dy = e.clientY - drag.sy;
        if (!didMoveRef.current && Math.abs(dx) + Math.abs(dy) > 3) didMoveRef.current = true;
        if (!didMoveRef.current) return;
        if (!drag.movedSnapshot) {
          onSnapshot(drag.base);
          drag.movedSnapshot = true;
        }
        const dxW = dx / viewport.zoom;
        const dyW = dy / viewport.zoom;
        const nx = clampCoord(snapValue(drag.sX + dxW, gridStep, snapEnabled));
        const ny = clampCoord(snapValue(drag.sY + dyW, gridStep, snapEnabled));
        // Local draft only — committed once in handlePointerUp.
        const next = drag.base.map((el) => {
          if (el.id !== drag.elementId) return el;
          if (el.type === "door" || el.type === "label") {
            return { ...el, x: nx, y: ny };
          }
          return el;
        });
        drag.lastElements = next;
        setDragElements(next);
        return;
      }

      if (drag.kind === "vertex") {
        didMoveRef.current = true;
        if (!drag.movedSnapshot) {
          onSnapshot(drag.base);
          drag.movedSnapshot = true;
        }
        const np = snapPoint(world, gridStep, snapEnabled);
        // Local draft only — committed once in handlePointerUp.
        const next = drag.base.map((el) => {
          if (el.id !== drag.elementId) return el;
          if (el.type === "wall" || el.type === "divider" || el.type === "areaShape") {
            const points = el.points.slice();
            points[drag.index] = np;
            return { ...el, points };
          }
          return el;
        });
        drag.lastElements = next;
        setDragElements(next);
        return;
      }
    },
    [screenToWorld, tables, viewport, gridStep, snapEnabled, setCursorWorld, onSnapshot, applyLiveTransforms],
  );

  // ── Pointer up on viewport ────────────────────────────────────────
  const handlePointerUp = useCallback(async () => {
    const drag = dragRef.current;
    dragRef.current = { kind: "none" };
    if (drag.kind === "pan" && drag.lastPanX != null && drag.lastPanY != null) {
      onViewportChange({
        zoom: viewport.zoom,
        panX: drag.lastPanX,
        panY: drag.lastPanY,
      });
    }
    if (drag.kind === "table" && didMoveRef.current && drag.lastX != null && drag.lastY != null) {
      const nx = Math.round(drag.lastX);
      const ny = Math.round(drag.lastY);
      onTableMove(drag.tableId, nx, ny);
      // Re-assign area if the table now sits inside a different area shape.
      if (onTableAreaChange) {
        const target = elements.find((el) => {
          if (el.type !== "areaShape") return false;
          return pointInPolygon({ x: nx + 1, y: ny + 1 }, el.points);
        }) as Extract<FloorPlanElement, { type: "areaShape" }> | undefined;
        if (target) {
          const t = tables.find((t) => t.id === drag.tableId);
          if (t && t.areaId !== target.areaId) {
            onTableAreaChange(drag.tableId, target.areaId);
          }
        }
      }
    }
    if (drag.kind === "resource" && didMoveRef.current && drag.lastX != null && drag.lastY != null) {
      onResourceMove(drag.resourceId, Math.round(drag.lastX), Math.round(drag.lastY));
    }
    if (drag.kind === "elementMove" || drag.kind === "vertex") {
      // Single commit for the whole drag (one store update → one PUT).
      if (didMoveRef.current && drag.lastElements) onElementsCommit(drag.lastElements);
      setDragElements(null);
    }
    didMoveRef.current = false;
  }, [tables, elements, viewport.zoom, onTableMove, onResourceMove, onTableAreaChange, onViewportChange, onElementsCommit]);

  // ── Right-click ────────────────────────────────────────────────────
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      // Right-click while drawing = finish the polyline (more discoverable
      // than double-click, and matches Inkscape / many CAD tools).
      if (draftType && draftRef.current.length >= (draftType === "area" ? 3 : 2)) {
        finishDraft(draftRef.current);
        return;
      }
      // Right-click while drawing with too few points = cancel the draft.
      if (draftType && draftRef.current.length > 0) {
        setDraft([]);
        return;
      }
      const world = screenToWorld(e.clientX, e.clientY);
      const resourceHit = hitResource(world, resources);
      if (resourceHit) {
        onSelectionChange({ kind: "resource", id: resourceHit.id });
        onContextRequest(e.clientX, e.clientY, { kind: "resource", id: resourceHit.id });
        return;
      }
      const tableHit = hitTable(world, tables);
      if (tableHit) {
        onSelectionChange({ kind: "table", id: tableHit.id });
        onContextRequest(e.clientX, e.clientY, { kind: "table", id: tableHit.id });
        return;
      }
      const elHit = hitTestElement(world, elements, 1.0 / viewport.zoom + 0.6);
      if (elHit) {
        if (elHit.kind === "vertex") {
          onContextRequest(e.clientX, e.clientY, { kind: "vertex", elementId: elHit.elementId, index: elHit.index });
        } else {
          onSelectionChange({ kind: "element", id: elHit.id });
          // For polylines, also resolve which segment was clicked so the menu
          // can offer "delete this segment" as a separate action.
          let segmentIndex: number | undefined;
          const target = elements.find((el) => el.id === elHit.id);
          if (target && (target.type === "wall" || target.type === "divider")) {
            const proj = projectOnPolyline(world, target.points);
            if (proj) segmentIndex = proj.segment;
          }
          onContextRequest(e.clientX, e.clientY, { kind: "element", id: elHit.id, segmentIndex });
        }
        return;
      }
      onContextRequest(e.clientX, e.clientY, { kind: "empty", worldX: world.x, worldY: world.y });
    },
    [draftType, finishDraft, setDraft, screenToWorld, tables, resources, elements, viewport, onContextRequest, onSelectionChange],
  );

  // ── Double-click on table ──────────────────────────────────────────
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const world = screenToWorld(e.clientX, e.clientY);
      const t = hitTable(world, tables);
      if (t && onTableActivate) onTableActivate(t);
      else {
        const el = hitTestElement(world, elements, 1.0 / viewport.zoom + 0.6);
        if (el?.kind === "element") {
          const target = elements.find((x) => x.id === el.id);
          if (target?.type === "label" && onLabelEdit) onLabelEdit(target.id);
        }
      }
    },
    [screenToWorld, tables, elements, viewport, onTableActivate, onLabelEdit],
  );

  // ── Esc cancels draft, Enter finishes ──────────────────────────────
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const cur = draftRef.current;
      if (e.key === "Escape") {
        if (cur.length > 0) setDraft([]);
      } else if (e.key === "Enter" && cur.length >= 2) {
        finishDraft(cur);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finishDraft, setDraft]);

  // Hint update
  useEffect(() => {
    if (!onHintChange) return;
    if (draftType && draft.length === 0) {
      onHintChange(`${labelFor(draftType)}: Klicke, um zu starten · Esc bricht ab.`);
    } else if (draftType && draft.length > 0) {
      const finishText = draftType === "area"
        ? "Doppelklick / Enter / Klick auf Startpunkt beendet"
        : "Doppelklick / Enter / Rechtsklick beendet";
      onHintChange(`${labelFor(draftType)}: weiter klicken · ${finishText} · Shift = 0/45/90° · Esc bricht ab`);
    } else if (tool === "door") {
      onHintChange("Tür platzieren: klicke an die gewünschte Stelle.");
    } else if (tool === "label") {
      onHintChange("Beschriftung platzieren: klicke an die gewünschte Stelle.");
    } else if (tool === "eraser") {
      onHintChange("Radieren: klicke ein Element an, um es zu löschen.");
    } else {
      onHintChange(null);
    }
  }, [tool, draftType, draft.length, onHintChange]);

  // Cursor preview while drawing — apply Shift constraint
  const previewCursor = useMemo(() => {
    if (!draftType || !cursorWorld || draft.length === 0) return cursorWorld;
    const last = draft[draft.length - 1];
    const constrained = constrainAngle(last, cursorWorld);
    return snapPoint(constrained, gridStep, snapEnabled);
  }, [draftType, cursorWorld, draft, gridStep, snapEnabled]);

  const cursor = useMemo(() => {
    if (tool === "pan" || spacebarPan) return "grab";
    if (tool === "select") return "default";
    if (tool === "eraser") return "crosshair";
    return "crosshair";
  }, [tool, spacebarPan]);

  return (
    <div
      ref={viewportRef}
      className="relative flex-1 rounded-xl overflow-hidden border border-[var(--color-outline-variant)] bg-[var(--color-surface-dim)]"
      style={{ cursor, minHeight: 480, touchAction: "none" }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
    >
      {/* Grid spans the entire viewport in *screen* space, but uses world coords via viewBox. */}
      <GridLayer
        ref={gridSvgRef}
        visible={gridVisible}
        step={gridStep}
        worldX={worldRect.x}
        worldY={worldRect.y}
        worldW={worldRect.w}
        worldH={worldRect.h}
      />
      {/* Transformed world */}
      <div
        ref={transformLayerRef}
        className="absolute inset-0"
        style={{
          transformOrigin: "0 0",
          transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
          willChange: "transform",
        }}
      >
        <AreaShapeLayer
          elements={renderElements}
          areas={areas}
          zoom={viewport.zoom}
          selection={selection}
          activeAreaId={activeAreaId}
        />
        <WallLayer
          elements={renderElements}
          zoom={viewport.zoom}
          selection={selection}
        />
        <DoorLayer
          elements={renderElements}
          zoom={viewport.zoom}
          selection={selection}
        />
        <LabelLayer
          elements={renderElements}
          selection={selection}
        />
        <CombinationLayer tables={tables.filter((t) => t.posX != null && t.posY != null)} />
        {draftType && (
          <DraftPolylineLayer
            draft={draft}
            cursor={previewCursor}
            type={draftType}
            zoom={viewport.zoom}
          />
        )}
      </div>
      {/* Tables: positioned in screen-px, manually panned, so text stays crisp.
          Hit-testing happens via world coords on the canvas pointerdown — these
          are pointer-events:none so they don't intercept. */}
      <TableLayer
        ref={tableLayerRef}
        tables={tables}
        zoom={viewport.zoom}
        panX={viewport.panX}
        panY={viewport.panY}
        selection={selection}
        showSeats={showSeats}
        activeAreaId={activeAreaId}
        tableTimers={tableTimers}
      />

      {/* Activities (resources) render above tables. */}
      <ActivityLayer
        ref={activityLayerRef}
        resources={resources}
        zoom={viewport.zoom}
        panX={viewport.panX}
        panY={viewport.panY}
        selection={selection}
      />

      {/* Status strip (cursor + zoom, coords in meters) */}
      <div className="absolute bottom-1.5 left-1.5 z-20 flex items-center gap-2 px-2 py-0.5 rounded bg-[var(--color-surface-container)]/85 text-[10px] tabular-nums text-[var(--color-on-surface-variant)] pointer-events-none font-mono">
        <span>{zoomToDisplayPercent(viewport.zoom)}%</span>
        {cursorWorld && (
          <span>
            x: {formatCoord(cursorWorld.x)} · y: {formatCoord(cursorWorld.y)}
          </span>
        )}
      </div>

      {/* Pan hint (subtle) */}
      {(tool === "pan" || spacebarPan) && (
        <div className="absolute top-1.5 left-1.5 z-20 px-2 py-0.5 rounded bg-[var(--color-surface-container)]/85 text-[10px] text-[var(--color-on-surface-variant)] pointer-events-none">
          Pan-Modus
        </div>
      )}
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────

function hitTable(world: FloorPoint, tables: Table[]) {
  for (let i = tables.length - 1; i >= 0; i--) {
    const t = tables[i];
    if (t.posX == null || t.posY == null) continue;
    const { w, h } = getTableDims(t);
    if (world.x >= t.posX && world.x <= t.posX + w && world.y >= t.posY && world.y <= t.posY + h) {
      return t;
    }
  }
  return null;
}

function hitResource(world: FloorPoint, resources: Resource[]) {
  for (let i = resources.length - 1; i >= 0; i--) {
    const r = resources[i];
    if (r.posX == null || r.posY == null) continue;
    const { w, h } = getResourceDims(r);
    if (world.x >= r.posX && world.x <= r.posX + w && world.y >= r.posY && world.y <= r.posY + h) {
      return r;
    }
  }
  return null;
}

// Floor-plan coords persist as smallint, validated server-side to [-500, 500].
// We keep a wide clamp (rather than no clamp) only so a runaway drag can't
// produce an out-of-range PUT that 400s and snaps the token back — within the
// range tokens move freely, including off the [0, 100] room into negative space.
const COORD_LIMIT = 500;
function clampCoord(v: number) {
  return Math.max(-COORD_LIMIT, Math.min(COORD_LIMIT, v));
}

function cryptoRandom() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Math.random().toString(36).slice(2)}`;
}

function labelFor(t: "wall" | "divider" | "area") {
  if (t === "wall") return "Wand";
  if (t === "divider") return "Trennlinie";
  return "Bereich";
}

