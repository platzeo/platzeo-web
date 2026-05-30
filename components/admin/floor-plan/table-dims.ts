import type { Resource, Table, TableSize, TableStatus } from "@/lib/types";

// Width / height in world units (1 unit ≈ 1% of the legacy reference canvas).
// Existing data was authored against this scale; we keep it.
export const TABLE_DIMS: Record<
  Table["shape"],
  Record<TableSize, { w: number; h: number }>
> = {
  rect: {
    sm: { w: 7, h: 5 },
    md: { w: 10, h: 7 },
    lg: { w: 14, h: 9 },
  },
  round: {
    sm: { w: 5, h: 5 },
    md: { w: 7, h: 7 },
    lg: { w: 10, h: 10 },
  },
};

export function getTableDims(table: Table): { w: number; h: number } {
  if (table.floorWidth != null && table.floorHeight != null) {
    return { w: table.floorWidth, h: table.floorHeight };
  }
  return TABLE_DIMS[table.shape][table.size ?? "md"];
}

// Default activity footprint (world units) when no custom size is set.
// Slightly larger than a dining table so a billiard/dart station reads clearly.
export const ACTIVITY_DIMS: Record<Resource["floorShape"], { w: number; h: number }> = {
  rect: { w: 12, h: 8 },
  round: { w: 8, h: 8 },
};

export function getResourceDims(resource: Resource): { w: number; h: number } {
  if (resource.floorWidth != null && resource.floorHeight != null) {
    return { w: resource.floorWidth, h: resource.floorHeight };
  }
  return ACTIVITY_DIMS[resource.floorShape ?? "rect"];
}

export const SIZE_LABELS: Record<TableSize, string> = {
  sm: "S",
  md: "M",
  lg: "L",
};

export const STATUS_LABELS: Record<TableStatus, string> = {
  free: "Frei",
  reserved: "Reserviert",
  occupied: "Besetzt",
  maintenance: "Gesperrt",
};

const STATUS_COLOR_VARS: Record<TableStatus, string> = {
  free: "var(--color-status-confirmed)",
  reserved: "var(--color-status-pending)",
  occupied: "var(--color-status-seated)",
  maintenance: "var(--color-error)",
};

export function statusTint(status: TableStatus, pct = 18) {
  return `color-mix(in oklab, ${STATUS_COLOR_VARS[status]} ${pct}%, var(--color-surface-container-lowest))`;
}

export const STATUS_COLORS: Record<
  TableStatus,
  { bg: string; border: string; dot: string }
> = {
  free: {
    bg: statusTint("free"),
    border: STATUS_COLOR_VARS.free,
    dot: "bg-[var(--color-status-confirmed)]",
  },
  reserved: {
    bg: statusTint("reserved"),
    border: STATUS_COLOR_VARS.reserved,
    dot: "bg-[var(--color-status-pending)]",
  },
  occupied: {
    bg: statusTint("occupied"),
    border: STATUS_COLOR_VARS.occupied,
    dot: "bg-[var(--color-status-seated)]",
  },
  maintenance: {
    bg: statusTint("maintenance"),
    border: STATUS_COLOR_VARS.maintenance,
    dot: "bg-[var(--color-error)]",
  },
};

export function getSeatPositions(
  table: Table,
  wPx: number,
  hPx: number,
): { x: number; y: number }[] {
  const isRound = table.shape === "round";
  const pad = 6;

  if (isRound) {
    const seats = table.seatLayout
      ? table.seatLayout.top + table.seatLayout.bottom + table.seatLayout.left + table.seatLayout.right
      : table.maxCapacity;
    if (seats <= 0) return [];
    const positions: { x: number; y: number }[] = [];
    const radius = wPx / 2 + pad + 4;
    for (let i = 0; i < seats; i++) {
      const angle = (2 * Math.PI * i) / seats - Math.PI / 2;
      positions.push({
        x: wPx / 2 + Math.cos(angle) * radius,
        y: hPx / 2 + Math.sin(angle) * radius,
      });
    }
    return positions;
  }

  const positions: { x: number; y: number }[] = [];
  let topCount: number, bottomCount: number, leftCount: number, rightCount: number;

  if (table.seatLayout) {
    topCount = table.seatLayout.top;
    bottomCount = table.seatLayout.bottom;
    leftCount = table.seatLayout.left;
    rightCount = table.seatLayout.right;
  } else {
    const seats = table.maxCapacity;
    if (seats <= 0) return [];
    const perimeter = 2 * (wPx + hPx);
    const tb = Math.max(1, Math.round((seats * wPx) / perimeter));
    const lr = Math.max(0, Math.ceil((seats - tb * 2) / 2));
    let placed = 0;
    topCount = Math.min(tb, seats - placed); placed += topCount;
    bottomCount = Math.min(tb, seats - placed); placed += bottomCount;
    leftCount = Math.min(lr, seats - placed); placed += leftCount;
    rightCount = seats - placed;
  }

  for (let i = 0; i < topCount; i++) {
    positions.push({ x: (wPx / (topCount + 1)) * (i + 1), y: -pad });
  }
  for (let i = 0; i < bottomCount; i++) {
    positions.push({ x: (wPx / (bottomCount + 1)) * (i + 1), y: hPx + pad });
  }
  for (let i = 0; i < leftCount; i++) {
    positions.push({ x: -pad, y: (hPx / (leftCount + 1)) * (i + 1) });
  }
  for (let i = 0; i < rightCount; i++) {
    positions.push({ x: wPx + pad, y: (hPx / (rightCount + 1)) * (i + 1) });
  }
  return positions;
}
