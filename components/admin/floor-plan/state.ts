"use client";

import { useCallback, useReducer, useRef } from "react";
import type { FloorPlanElement } from "@/lib/types";
import type { Selection, Tool, Viewport } from "./types";
import { MIN_ZOOM, MAX_ZOOM, ZOOM_RATIO, BASELINE_ZOOM } from "./types";

type EditorState = {
  tool: Tool;
  selection: Selection;
  viewport: Viewport;
  snapEnabled: boolean;
  gridVisible: boolean;
  gridStep: number;
  showSeats: boolean;
  // Undo/redo: stack of element snapshots.
  undoStack: FloorPlanElement[][];
  redoStack: FloorPlanElement[][];
};

type EditorAction =
  | { type: "set-tool"; tool: Tool }
  | { type: "set-selection"; selection: Selection }
  | { type: "set-viewport"; viewport: Viewport }
  | { type: "pan-by"; dx: number; dy: number }
  | { type: "zoom-at"; cursorX: number; cursorY: number; direction: 1 | -1 }
  | { type: "zoom-to"; zoom: number; cursorX: number; cursorY: number }
  | { type: "reset-view" }
  | { type: "fit-to"; bounds: { minX: number; minY: number; maxX: number; maxY: number }; viewportW: number; viewportH: number }
  | { type: "toggle-snap" }
  | { type: "toggle-grid" }
  | { type: "set-grid-step"; step: number }
  | { type: "toggle-seats" }
  | { type: "snapshot"; previous: FloorPlanElement[] }
  | { type: "undo"; current: FloorPlanElement[] }
  | { type: "redo"; current: FloorPlanElement[] }
  | { type: "clear-history" };

const UNDO_LIMIT = 50;

function reducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "set-tool":
      return { ...state, tool: action.tool, selection: null };
    case "set-selection":
      return { ...state, selection: action.selection };
    case "set-viewport":
      return { ...state, viewport: action.viewport };
    case "pan-by":
      return {
        ...state,
        viewport: {
          ...state.viewport,
          panX: state.viewport.panX + action.dx,
          panY: state.viewport.panY + action.dy,
        },
      };
    case "zoom-at": {
      const { cursorX, cursorY, direction } = action;
      const z = state.viewport.zoom;
      const factor = direction === 1 ? ZOOM_RATIO : 1 / ZOOM_RATIO;
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor));
      if (next === z) return state;
      const scale = next / z;
      return {
        ...state,
        viewport: {
          zoom: next,
          panX: cursorX - (cursorX - state.viewport.panX) * scale,
          panY: cursorY - (cursorY - state.viewport.panY) * scale,
        },
      };
    }
    case "zoom-to": {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, action.zoom));
      const z = state.viewport.zoom;
      if (next === z) return state;
      const scale = next / z;
      return {
        ...state,
        viewport: {
          zoom: next,
          panX: action.cursorX - (action.cursorX - state.viewport.panX) * scale,
          panY: action.cursorY - (action.cursorY - state.viewport.panY) * scale,
        },
      };
    }
    case "reset-view":
      return { ...state, viewport: { zoom: BASELINE_ZOOM, panX: 0, panY: 0 } };
    case "fit-to": {
      const { bounds, viewportW, viewportH } = action;
      const w = Math.max(1, bounds.maxX - bounds.minX);
      const h = Math.max(1, bounds.maxY - bounds.minY);
      const padding = 0.08;
      const zoomX = (viewportW * (1 - padding * 2)) / w;
      const zoomY = (viewportH * (1 - padding * 2)) / h;
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(zoomX, zoomY)));
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      return {
        ...state,
        viewport: {
          zoom,
          panX: viewportW / 2 - cx * zoom,
          panY: viewportH / 2 - cy * zoom,
        },
      };
    }
    case "toggle-snap":
      return { ...state, snapEnabled: !state.snapEnabled };
    case "toggle-grid":
      return { ...state, gridVisible: !state.gridVisible };
    case "set-grid-step":
      return { ...state, gridStep: Math.max(0.5, action.step) };
    case "toggle-seats":
      return { ...state, showSeats: !state.showSeats };
    case "snapshot": {
      const stack = [...state.undoStack, action.previous];
      if (stack.length > UNDO_LIMIT) stack.shift();
      return { ...state, undoStack: stack, redoStack: [] };
    }
    case "undo": {
      if (state.undoStack.length === 0) return state;
      const stack = state.undoStack.slice(0, -1);
      return {
        ...state,
        undoStack: stack,
        redoStack: [...state.redoStack, action.current],
      };
    }
    case "redo": {
      if (state.redoStack.length === 0) return state;
      const stack = state.redoStack.slice(0, -1);
      return {
        ...state,
        redoStack: stack,
        undoStack: [...state.undoStack, action.current],
      };
    }
    case "clear-history":
      return { ...state, undoStack: [], redoStack: [] };
  }
}

const INITIAL: EditorState = {
  tool: "select",
  selection: null,
  viewport: { zoom: BASELINE_ZOOM, panX: 0, panY: 0 },
  snapEnabled: true,
  gridVisible: true,
  gridStep: 2,
  showSeats: true,
  undoStack: [],
  redoStack: [],
};

export function useEditorState() {
  const [state, dispatch] = useReducer(reducer, INITIAL);

  // Coalesce drag-style snapshots within COALESCE_MS.
  const lastSnapshotAt = useRef(0);
  const COALESCE_MS = 500;

  const snapshot = useCallback((previous: FloorPlanElement[]) => {
    const now = Date.now();
    if (now - lastSnapshotAt.current < COALESCE_MS) return;
    lastSnapshotAt.current = now;
    dispatch({ type: "snapshot", previous });
  }, []);

  return { state, dispatch, snapshot };
}

export type EditorDispatch = ReturnType<typeof useEditorState>["dispatch"];
export type { EditorState };
