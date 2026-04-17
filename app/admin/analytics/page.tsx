"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Preset = "7" | "30" | "90" | "custom";
type Tab = "reservations" | "funnel" | "loyalty";

interface DailyPoint {
  date: string;
  reservations: number;
  covers: number;
  cancelled: number;
  noShow: number;
}

interface AnalyticsResponse {
  range: { from: string; to: string };
  totals: {
    reservations: number;
    covers: number;
    cancelled: number;
    noShow: number;
    avgPartySize: number;
    noShowRate: number;
    cancellationRate: number;
    avgLeadTimeHours: number;
  };
  daily: DailyPoint[];
  sources: { source: string; count: number; covers: number }[];
  statuses: { status: string; count: number }[];
  hours: { hour: number; count: number; covers: number }[];
  dayOfWeek: { dow: number; count: number; covers: number }[];
  occasions: { occasion: string; count: number }[];
  partySizes: { size: number; count: number }[];
  topGuests: {
    guestId: string;
    firstName: string;
    lastName: string;
    visits: number;
    covers: number;
  }[];
}

interface FunnelResponse {
  range: { from: string; to: string };
  funnel: {
    view: number;
    date_selected: number;
    time_selected: number;
    submit_started: number;
    submit_succeeded: number;
    submit_failed: number;
  };
  totals: {
    sessions: number;
    conversions: number;
    failures: number;
    conversionRate: number;
    avgSessionSeconds: number;
  };
  daily: { date: string; sessions: number; conversions: number }[];
  requestedTimes: { time: string; count: number }[];
  requestedDates: { date: string; count: number }[];
  partySizes: { size: number; count: number }[];
  referrers: { referrer: string; sessions: number }[];
  devices: { bucket: string; sessions: number }[];
}

interface LoyaltyResponse {
  hasProgram: boolean;
  range: { from: string; to: string };
  program?: {
    id: string;
    slug: string;
    active: boolean;
    mode: "stamp" | "points";
    stampsRequired: number;
    pointsPerVisit: number;
    rewardTitle: string;
    unitNameSingular: string | null;
    unitNamePlural: string | null;
  };
  cards?: {
    total: number;
    active: number;
    blocked: number;
    expired: number;
    newInRange: number;
    totalPoints: number;
    totalStamps: number;
    totalRedeemed: number;
  };
  transactions?: {
    earn: { count: number; delta: number };
    redeem: { count: number; delta: number };
    adjust: { count: number; delta: number };
    expire: { count: number; delta: number };
  };
  daily?: {
    date: string;
    earn: number;
    redeem: number;
    earnDelta: number;
    redeemDelta: number;
  }[];
  topGuests?: {
    cardId: string;
    cardNumber: string;
    name: string;
    email: string | null;
    points: number;
    stamps: number;
    redeemed: number;
    lastUsedAt: string | null;
  }[];
  rewards?: {
    id: string;
    title: string;
    kind: string;
    cost: number;
    active: boolean;
    maxRedemptions: number | null;
  }[];
  rewardRedemptions?: { title: string; count: number }[];
}

const SOURCE_LABEL: Record<string, string> = {
  online: "Online",
  phone: "Telefon",
  walkin: "Walk-in",
  google: "Google",
  api: "API",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Ausstehend",
  confirmed: "Bestätigt",
  seated: "Platziert",
  completed: "Abgeschlossen",
  cancelled: "Storniert",
  no_show: "No-Show",
};

const STATUS_COLOR: Record<string, string> = {
  pending: "var(--color-status-pending)",
  confirmed: "var(--color-status-confirmed)",
  seated: "var(--color-status-seated)",
  completed: "var(--color-status-completed)",
  cancelled: "var(--color-status-cancelled)",
  no_show: "var(--color-error)",
};

const FUNNEL_LABEL: Record<string, string> = {
  view: "Seitenaufruf",
  date_selected: "Datum gewählt",
  time_selected: "Zeit gewählt",
  submit_started: "Absenden",
  submit_succeeded: "Erfolg",
};

const DOW_LABEL = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function isoDate(d: Date) {
  return d.toISOString().split("T")[0];
}

function rangeFromPreset(preset: Preset): { from: string; to: string } | null {
  if (preset === "custom") return null;
  const days = parseInt(preset, 10);
  const to = new Date();
  const from = new Date(to);
  from.setDate(to.getDate() - (days - 1));
  return { from: isoDate(from), to: isoDate(to) };
}

function formatDateShort(date: string) {
  return new Date(date + "T00:00:00").toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
  });
}

function formatDuration(seconds: number) {
  if (seconds <= 0) return "0s";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${s}s`;
}

function Kpi({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div
        className="w-[3px] self-stretch rounded-full flex-shrink-0"
        style={{ backgroundColor: accent }}
      />
      <div>
        <p className="font-display text-[1.75rem] font-semibold leading-none text-[var(--color-on-surface)]">
          {value}
        </p>
        <p className="text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--color-on-surface-variant)] mt-2">
          {label}
        </p>
        {sub && (
          <p className="text-xs text-[var(--color-outline)] mt-0.5">{sub}</p>
        )}
      </div>
    </div>
  );
}

function SectionTitle({
  title,
  hint,
}: {
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex items-baseline justify-between mb-3">
      <h2 className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-on-surface-variant)]">
        {title}
      </h2>
      {hint && (
        <span className="text-xs text-[var(--color-outline)]">{hint}</span>
      )}
    </div>
  );
}

function formatDateLong(date: string) {
  return new Date(date + "T00:00:00").toLocaleDateString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function DailyChart({ data }: { data: DailyPoint[] }) {
  const W = 720;
  const H = 200;
  const PAD_L = 32;
  const PAD_R = 12;
  const PAD_T = 12;
  const PAD_B = 24;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const max = Math.max(1, ...data.map((d) => d.covers));
  const stepX = data.length > 1 ? innerW / (data.length - 1) : 0;

  const coords = data.map((d, i) => ({
    x: PAD_L + i * stepX,
    y: PAD_T + innerH - (d.covers / max) * innerH,
  }));

  const points = coords.map((c) => `${c.x},${c.y}`).join(" ");

  const areaPath =
    data.length > 1
      ? `M ${PAD_L},${PAD_T + innerH} L ${points} L ${PAD_L + innerW},${PAD_T + innerH} Z`
      : "";

  const tickCount = 4;
  const yTicks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const value = Math.round((max * i) / tickCount);
    const y = PAD_T + innerH - (i / tickCount) * innerH;
    return { value, y };
  });

  const labelStride = Math.max(1, Math.ceil(data.length / 8));

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const handleMove = (clientX: number) => {
    if (!containerRef.current || data.length === 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const xRatio = (clientX - rect.left) / rect.width;
    const xInVB = xRatio * W;
    if (xInVB < PAD_L - stepX / 2 || xInVB > PAD_L + innerW + stepX / 2) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round((xInVB - PAD_L) / Math.max(stepX, 1));
    const clamped = Math.max(0, Math.min(data.length - 1, idx));
    setHoverIdx(clamped);
  };

  const hover = hoverIdx !== null ? data[hoverIdx] : null;
  const hoverPoint = hoverIdx !== null ? coords[hoverIdx] : null;
  const hoverLeftPct = hoverPoint ? (hoverPoint.x / W) * 100 : 0;
  const hoverTopPct = hoverPoint ? (hoverPoint.y / H) * 100 : 0;
  const tooltipOnLeft = hoverLeftPct > 65;

  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
      <SectionTitle title="Gäste pro Tag" hint={`max ${max}`} />
      <div className="w-full overflow-x-auto">
        <div
          ref={containerRef}
          className="relative w-full min-w-[480px]"
          style={{ aspectRatio: `${W} / ${H}` }}
          onMouseMove={(e) => handleMove(e.clientX)}
          onMouseLeave={() => setHoverIdx(null)}
          onTouchStart={(e) => handleMove(e.touches[0].clientX)}
          onTouchMove={(e) => handleMove(e.touches[0].clientX)}
          onTouchEnd={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="absolute inset-0 w-full h-full"
            preserveAspectRatio="none"
          >
            {yTicks.map((t, i) => (
              <g key={i}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + innerW}
                  y1={t.y}
                  y2={t.y}
                  stroke="var(--color-surface-container)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={PAD_L - 6}
                  y={t.y + 3}
                  textAnchor="end"
                  fontSize={9}
                  fill="var(--color-outline)"
                >
                  {t.value}
                </text>
              </g>
            ))}
            {areaPath && (
              <path d={areaPath} fill="var(--color-primary)" opacity={0.12} />
            )}
            {data.length > 1 && (
              <polyline
                points={points}
                fill="none"
                stroke="var(--color-primary)"
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {hoverPoint && (
              <line
                x1={hoverPoint.x}
                x2={hoverPoint.x}
                y1={PAD_T}
                y2={PAD_T + innerH}
                stroke="var(--color-primary)"
                strokeWidth={1}
                strokeDasharray="3 3"
                opacity={0.5}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {data.map((d, i) => {
              if (i % labelStride !== 0 && i !== data.length - 1) return null;
              const x = PAD_L + i * stepX;
              return (
                <text
                  key={d.date}
                  x={x}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize={9}
                  fill="var(--color-outline)"
                >
                  {formatDateShort(d.date)}
                </text>
              );
            })}
          </svg>

          {hoverPoint && (
            <div
              className="absolute w-2.5 h-2.5 rounded-full bg-[var(--color-primary)] ring-2 ring-[var(--color-surface-container-lowest)] pointer-events-none -translate-x-1/2 -translate-y-1/2"
              style={{
                left: `${hoverLeftPct}%`,
                top: `${hoverTopPct}%`,
              }}
            />
          )}

          {hover && hoverPoint && (
            <div
              className={cn(
                "absolute z-10 pointer-events-none bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-md shadow-lg px-3 py-2 text-xs whitespace-nowrap",
                "transform -translate-y-1/2",
                tooltipOnLeft ? "-translate-x-full" : ""
              )}
              style={{
                left: `calc(${hoverLeftPct}% + ${tooltipOnLeft ? -10 : 10}px)`,
                top: `${hoverTopPct}%`,
              }}
            >
              <p className="font-semibold mb-1 text-[10px] uppercase tracking-wider opacity-70">
                {formatDateLong(hover.date)}
              </p>
              <div className="flex items-center justify-between gap-4">
                <span className="opacity-80">Gäste</span>
                <span className="font-semibold tabular-nums">
                  {hover.covers}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="opacity-80">Reservierungen</span>
                <span className="font-semibold tabular-nums">
                  {hover.reservations}
                </span>
              </div>
              {(hover.cancelled > 0 || hover.noShow > 0) && (
                <>
                  <div className="border-t border-white/10 my-1" />
                  {hover.cancelled > 0 && (
                    <div className="flex items-center justify-between gap-4">
                      <span className="opacity-80">Storniert</span>
                      <span className="font-semibold tabular-nums">
                        {hover.cancelled}
                      </span>
                    </div>
                  )}
                  {hover.noShow > 0 && (
                    <div className="flex items-center justify-between gap-4">
                      <span className="opacity-80">No-Shows</span>
                      <span className="font-semibold tabular-nums">
                        {hover.noShow}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DualLineChart({
  data,
  primaryKey,
  secondaryKey,
  primaryLabel,
  secondaryLabel,
  title,
}: {
  data: { date: string; [k: string]: number | string }[];
  primaryKey: string;
  secondaryKey: string;
  primaryLabel: string;
  secondaryLabel: string;
  title: string;
}) {
  const W = 720;
  const H = 200;
  const PAD_L = 32;
  const PAD_R = 12;
  const PAD_T = 12;
  const PAD_B = 24;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const max = Math.max(
    1,
    ...data.map((d) =>
      Math.max(Number(d[primaryKey]) || 0, Number(d[secondaryKey]) || 0),
    ),
  );
  const stepX = data.length > 1 ? innerW / (data.length - 1) : 0;

  const coordsFor = (key: string) =>
    data.map((d, i) => ({
      x: PAD_L + i * stepX,
      y: PAD_T + innerH - ((Number(d[key]) || 0) / max) * innerH,
    }));

  const primaryCoords = coordsFor(primaryKey);
  const secondaryCoords = coordsFor(secondaryKey);
  const primaryPts = primaryCoords.map((c) => `${c.x},${c.y}`).join(" ");
  const secondaryPts = secondaryCoords.map((c) => `${c.x},${c.y}`).join(" ");

  const tickCount = 4;
  const yTicks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const value = Math.round((max * i) / tickCount);
    const y = PAD_T + innerH - (i / tickCount) * innerH;
    return { value, y };
  });

  const labelStride = Math.max(1, Math.ceil(data.length / 8));

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const handleMove = (clientX: number) => {
    if (!containerRef.current || data.length === 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const xRatio = (clientX - rect.left) / rect.width;
    const xInVB = xRatio * W;
    if (xInVB < PAD_L - stepX / 2 || xInVB > PAD_L + innerW + stepX / 2) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round((xInVB - PAD_L) / Math.max(stepX, 1));
    const clamped = Math.max(0, Math.min(data.length - 1, idx));
    setHoverIdx(clamped);
  };

  const hover = hoverIdx !== null ? data[hoverIdx] : null;
  const hoverPoint = hoverIdx !== null ? primaryCoords[hoverIdx] : null;
  const hoverLeftPct = hoverPoint ? (hoverPoint.x / W) * 100 : 0;
  const tooltipOnLeft = hoverLeftPct > 65;

  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--color-on-surface-variant)]">
          {title}
        </h2>
        <div className="flex items-center gap-3 text-[10px]">
          <span className="flex items-center gap-1.5 text-[var(--color-on-surface-variant)]">
            <span className="w-2 h-2 rounded-full bg-[var(--color-primary)]" />
            {primaryLabel}
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-on-surface-variant)]">
            <span className="w-2 h-2 rounded-full bg-[var(--color-status-confirmed)]" />
            {secondaryLabel}
          </span>
        </div>
      </div>
      <div className="w-full overflow-x-auto">
        <div
          ref={containerRef}
          className="relative w-full min-w-[480px]"
          style={{ aspectRatio: `${W} / ${H}` }}
          onMouseMove={(e) => handleMove(e.clientX)}
          onMouseLeave={() => setHoverIdx(null)}
          onTouchStart={(e) => handleMove(e.touches[0].clientX)}
          onTouchMove={(e) => handleMove(e.touches[0].clientX)}
          onTouchEnd={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="absolute inset-0 w-full h-full"
            preserveAspectRatio="none"
          >
            {yTicks.map((t, i) => (
              <g key={i}>
                <line
                  x1={PAD_L}
                  x2={PAD_L + innerW}
                  y1={t.y}
                  y2={t.y}
                  stroke="var(--color-surface-container)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  x={PAD_L - 6}
                  y={t.y + 3}
                  textAnchor="end"
                  fontSize={9}
                  fill="var(--color-outline)"
                >
                  {t.value}
                </text>
              </g>
            ))}
            {data.length > 1 && (
              <>
                <polyline
                  points={primaryPts}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <polyline
                  points={secondaryPts}
                  fill="none"
                  stroke="var(--color-status-confirmed)"
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
            {hoverPoint && (
              <line
                x1={hoverPoint.x}
                x2={hoverPoint.x}
                y1={PAD_T}
                y2={PAD_T + innerH}
                stroke="var(--color-primary)"
                strokeWidth={1}
                strokeDasharray="3 3"
                opacity={0.5}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {data.map((d, i) => {
              if (i % labelStride !== 0 && i !== data.length - 1) return null;
              const x = PAD_L + i * stepX;
              return (
                <text
                  key={d.date as string}
                  x={x}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize={9}
                  fill="var(--color-outline)"
                >
                  {formatDateShort(d.date as string)}
                </text>
              );
            })}
          </svg>

          {hover && hoverPoint && (
            <div
              className={cn(
                "absolute z-10 pointer-events-none bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-md shadow-lg px-3 py-2 text-xs whitespace-nowrap",
                "transform -translate-y-1/2",
                tooltipOnLeft ? "-translate-x-full" : ""
              )}
              style={{
                left: `calc(${hoverLeftPct}% + ${tooltipOnLeft ? -10 : 10}px)`,
                top: `50%`,
              }}
            >
              <p className="font-semibold mb-1 text-[10px] uppercase tracking-wider opacity-70">
                {formatDateLong(hover.date as string)}
              </p>
              <div className="flex items-center justify-between gap-4">
                <span className="opacity-80">{primaryLabel}</span>
                <span className="font-semibold tabular-nums">
                  {Number(hover[primaryKey]) || 0}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="opacity-80">{secondaryLabel}</span>
                <span className="font-semibold tabular-nums">
                  {Number(hover[secondaryKey]) || 0}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HBarList({
  rows,
  color,
  total,
}: {
  rows: { label: string; value: number; sub?: string }[];
  color: string;
  total?: number;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  const [hover, setHover] = useState<string | null>(null);
  if (rows.length === 0) {
    return (
      <p className="text-xs text-[var(--color-outline)] py-4">Keine Daten</p>
    );
  }
  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const isHover = hover === r.label;
        const pct = sum > 0 ? (r.value / sum) * 100 : 0;
        return (
          <div
            key={r.label}
            onMouseEnter={() => setHover(r.label)}
            onMouseLeave={() => setHover(null)}
            className="cursor-default rounded px-1 -mx-1 py-0.5 transition-colors hover:bg-[var(--color-surface-container-low)]"
          >
            <div className="flex items-baseline justify-between text-xs mb-1">
              <span className="font-medium text-[var(--color-on-surface)]">
                {r.label}
              </span>
              <span className="text-[var(--color-on-surface-variant)] tabular-nums">
                {isHover ? (
                  <>
                    {r.value}
                    <span className="text-[var(--color-outline)] ml-1.5">
                      · {pct.toFixed(0)}%
                    </span>
                  </>
                ) : (
                  <>
                    {r.value}
                    {r.sub && (
                      <span className="text-[var(--color-outline)] ml-1.5">
                        · {r.sub}
                      </span>
                    )}
                  </>
                )}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--color-surface-container)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${(r.value / max) * 100}%`,
                  backgroundColor: color,
                  filter: isHover ? "brightness(1.1)" : undefined,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function VBarChart({
  rows,
  color,
  unit = "",
  labelPrefix = "",
}: {
  rows: { label: string; value: number }[];
  color: string;
  unit?: string;
  labelPrefix?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (rows.length === 0) {
    return (
      <p className="text-xs text-[var(--color-outline)] py-4">Keine Daten</p>
    );
  }
  const hover = hoverIdx !== null ? rows[hoverIdx] : null;
  return (
    <div className="relative">
      <div
        className="flex items-stretch gap-1.5 h-32"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {rows.map((r, i) => {
          const h = (r.value / max) * 100;
          const isHover = hoverIdx === i;
          return (
            <div
              key={r.label}
              onMouseEnter={() => setHoverIdx(i)}
              className="flex-1 flex flex-col items-center gap-1.5 cursor-default group"
            >
              <span
                className={cn(
                  "text-[9px] font-medium tabular-nums transition-opacity",
                  isHover
                    ? "text-[var(--color-on-surface)] opacity-100"
                    : "text-[var(--color-on-surface-variant)] opacity-70"
                )}
              >
                {r.value || ""}
              </span>
              <div className="w-full flex-1 flex items-end">
                <div
                  className="w-full rounded-t transition-all"
                  style={{
                    height: `${h}%`,
                    backgroundColor: color,
                    minHeight: r.value > 0 ? 2 : 0,
                    filter: isHover
                      ? "brightness(1.15)"
                      : hoverIdx !== null
                        ? "brightness(0.85)"
                        : undefined,
                  }}
                />
              </div>
              <span
                className={cn(
                  "text-[10px] transition-colors",
                  isHover
                    ? "text-[var(--color-on-surface)] font-medium"
                    : "text-[var(--color-outline)]"
                )}
              >
                {r.label}
              </span>
            </div>
          );
        })}
      </div>
      {hover && (
        <div className="absolute -top-2 left-1/2 -translate-x-1/2 -translate-y-full bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-md shadow-lg px-2.5 py-1.5 text-xs whitespace-nowrap pointer-events-none">
          <span className="opacity-80">
            {labelPrefix}
            {hover.label}
            {unit}
          </span>
          <span className="font-semibold ml-2 tabular-nums">
            {hover.value}
          </span>
        </div>
      )}
    </div>
  );
}

function FunnelStages({ funnel }: { funnel: FunnelResponse["funnel"] }) {
  const stages: { key: keyof FunnelResponse["funnel"]; label: string }[] = [
    { key: "view", label: FUNNEL_LABEL.view },
    { key: "date_selected", label: FUNNEL_LABEL.date_selected },
    { key: "time_selected", label: FUNNEL_LABEL.time_selected },
    { key: "submit_started", label: FUNNEL_LABEL.submit_started },
    { key: "submit_succeeded", label: FUNNEL_LABEL.submit_succeeded },
  ];
  const top = funnel.view || 1;
  return (
    <div className="space-y-2">
      {stages.map((s, i) => {
        const value = funnel[s.key] ?? 0;
        const widthPct = (value / top) * 100;
        const prev = i > 0 ? funnel[stages[i - 1].key] ?? 0 : null;
        const stepDrop =
          prev && prev > 0 ? Math.round((1 - value / prev) * 100) : null;
        const totalPct = top > 0 ? Math.round((value / top) * 100) : 0;
        return (
          <div key={s.key}>
            <div className="flex items-baseline justify-between text-xs mb-1">
              <span className="font-medium text-[var(--color-on-surface)]">
                {s.label}
              </span>
              <span className="text-[var(--color-on-surface-variant)] tabular-nums">
                {value}
                <span className="text-[var(--color-outline)] ml-1.5">
                  · {totalPct}%
                </span>
                {stepDrop !== null && stepDrop > 0 && (
                  <span className="text-[var(--color-error)] ml-1.5">
                    −{stepDrop}%
                  </span>
                )}
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--color-surface-container)] overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${widthPct}%`,
                  backgroundColor: "var(--color-primary)",
                  opacity: 1 - i * 0.12,
                }}
              />
            </div>
          </div>
        );
      })}
      {funnel.submit_failed > 0 && (
        <div className="pt-2 mt-3 border-t border-[var(--color-surface-container)]">
          <div className="flex items-baseline justify-between text-xs">
            <span className="font-medium text-[var(--color-error)]">
              Fehlgeschlagene Buchungen
            </span>
            <span className="tabular-nums text-[var(--color-error)]">
              {funnel.submit_failed}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function ReservationsView({ data }: { data: AnalyticsResponse }) {
  const sourceRows = useMemo(
    () =>
      [...data.sources]
        .sort((a, b) => b.count - a.count)
        .map((s) => ({
          label: SOURCE_LABEL[s.source] ?? s.source,
          value: s.count,
          sub: `${s.covers} Gäste`,
        })),
    [data],
  );

  const statusRows = useMemo(() => {
    const order = [
      "pending",
      "confirmed",
      "seated",
      "completed",
      "cancelled",
      "no_show",
    ];
    return order
      .map((status) => {
        const row = data.statuses.find((s) => s.status === status);
        return {
          status,
          label: STATUS_LABEL[status] ?? status,
          value: row?.count ?? 0,
        };
      })
      .filter((r) => r.value > 0);
  }, [data]);

  const hourRows = useMemo(() => {
    if (data.hours.length === 0) return [];
    const minHour = Math.min(...data.hours.map((h) => h.hour));
    const maxHour = Math.max(...data.hours.map((h) => h.hour));
    const map = new Map(data.hours.map((h) => [h.hour, h.count]));
    const rows: { label: string; value: number }[] = [];
    for (let h = minHour; h <= maxHour; h++) {
      rows.push({ label: `${h}`, value: map.get(h) ?? 0 });
    }
    return rows;
  }, [data]);

  const dowRows = useMemo(() => {
    const counts = new Array(7).fill(0);
    for (const r of data.dayOfWeek) {
      const idx = r.dow === 0 ? 6 : r.dow - 1;
      counts[idx] += r.count;
    }
    return DOW_LABEL.map((label, i) => ({ label, value: counts[i] }));
  }, [data]);

  const partySizeRows = useMemo(() => {
    if (data.partySizes.length === 0) return [];
    const maxSize = Math.max(...data.partySizes.map((p) => p.size));
    const map = new Map(data.partySizes.map((p) => [p.size, p.count]));
    const rows: { label: string; value: number }[] = [];
    for (let s = 1; s <= maxSize; s++) {
      rows.push({ label: `${s}`, value: map.get(s) ?? 0 });
    }
    return rows;
  }, [data]);

  return (
    <>
      <div className="bg-[var(--color-surface-container-low)] rounded-xl px-4 sm:px-7 py-5 sm:py-6 grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-4 sm:gap-6">
        <Kpi
          label="Gäste"
          value={data.totals.covers}
          sub={`Ø ${data.totals.avgPartySize} pro Buchung`}
          accent="var(--color-primary)"
        />
        <Kpi
          label="Reservierungen"
          value={data.totals.reservations}
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Stornoquote"
          value={`${data.totals.cancellationRate}%`}
          sub={`${data.totals.cancelled} storniert`}
          accent="var(--color-status-cancelled)"
        />
        <Kpi
          label="No-Show-Quote"
          value={`${data.totals.noShowRate}%`}
          sub={`${data.totals.noShow} No-Shows`}
          accent="var(--color-error)"
        />
        <Kpi
          label="Vorlauf"
          value={`${data.totals.avgLeadTimeHours}h`}
          sub="Ø Buchung vor Termin"
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label="Tage"
          value={data.daily.length}
          sub="im Zeitraum"
          accent="var(--color-outline)"
        />
      </div>

      <DailyChart data={data.daily} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Buchungskanäle" />
          <HBarList rows={sourceRows} color="var(--color-primary)" />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Status-Verteilung" />
          {statusRows.length === 0 ? (
            <p className="text-xs text-[var(--color-outline)] py-4">
              Keine Daten
            </p>
          ) : (
            <div className="space-y-2.5">
              {statusRows.map((r) => {
                const total = statusRows.reduce((s, x) => s + x.value, 0);
                const pct = total > 0 ? (r.value / total) * 100 : 0;
                return (
                  <div key={r.status}>
                    <div className="flex items-baseline justify-between text-xs mb-1">
                      <span className="font-medium text-[var(--color-on-surface)]">
                        {r.label}
                      </span>
                      <span className="text-[var(--color-on-surface-variant)] tabular-nums">
                        {r.value}
                        <span className="text-[var(--color-outline)] ml-1.5">
                          · {pct.toFixed(0)}%
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--color-surface-container)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: STATUS_COLOR[r.status],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Tageszeit (Stunde)" />
          <VBarChart rows={hourRows} color="var(--color-primary)" unit=":00" />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Wochentag" />
          <VBarChart rows={dowRows} color="var(--color-tertiary)" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Personenanzahl" />
          <VBarChart
            rows={partySizeRows}
            color="var(--color-status-confirmed)"
            unit=" Personen"
          />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Anlässe" />
          <HBarList
            rows={data.occasions.map((o) => ({
              label: o.occasion,
              value: o.count,
            }))}
            color="var(--color-tertiary)"
          />
        </div>
      </div>

      <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
        <SectionTitle
          title="Top-Gäste"
          hint={`${data.topGuests.length} im Zeitraum`}
        />
        {data.topGuests.length === 0 ? (
          <p className="text-xs text-[var(--color-outline)] py-4">
            Keine Daten
          </p>
        ) : (
          <div className="divide-y divide-[var(--color-surface-container-low)]">
            {data.topGuests.map((g, i) => (
              <div
                key={g.guestId}
                className="flex items-center gap-4 py-2.5"
              >
                <span className="w-6 text-xs text-[var(--color-outline)] tabular-nums">
                  {i + 1}.
                </span>
                <span className="flex-1 text-sm font-medium text-[var(--color-on-surface)] truncate">
                  {g.firstName} {g.lastName}
                </span>
                <span className="text-xs text-[var(--color-on-surface-variant)] tabular-nums">
                  {g.visits} Besuche
                </span>
                <span className="text-xs text-[var(--color-outline)] tabular-nums w-16 text-right">
                  {g.covers} Gäste
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function FunnelView({ data }: { data: FunnelResponse }) {
  const partySizeRows = useMemo(() => {
    if (data.partySizes.length === 0) return [];
    const maxSize = Math.max(...data.partySizes.map((p) => p.size));
    const map = new Map(data.partySizes.map((p) => [p.size, p.count]));
    const rows: { label: string; value: number }[] = [];
    for (let s = 1; s <= maxSize; s++) {
      rows.push({ label: `${s}`, value: map.get(s) ?? 0 });
    }
    return rows;
  }, [data]);

  return (
    <>
      <div className="bg-[var(--color-surface-container-low)] rounded-xl px-4 sm:px-7 py-5 sm:py-6 grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-6">
        <Kpi
          label="Sitzungen"
          value={data.totals.sessions}
          sub="Eindeutige Besucher"
          accent="var(--color-primary)"
        />
        <Kpi
          label="Buchungen"
          value={data.totals.conversions}
          sub={`${data.funnel.submit_failed} Fehler`}
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label="Conversion"
          value={`${data.totals.conversionRate}%`}
          sub="Sitzung → Buchung"
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Abbruch"
          value={`${
            100 - Math.round((data.totals.conversions / Math.max(1, data.totals.sessions)) * 100)
          }%`}
          sub="Ohne Abschluss"
          accent="var(--color-error)"
        />
        <Kpi
          label="Sitzungsdauer"
          value={formatDuration(data.totals.avgSessionSeconds)}
          sub="Ø pro Besucher"
          accent="var(--color-outline)"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle
            title="Buchungs-Funnel"
            hint={`${data.funnel.view} Sitzungen`}
          />
          <FunnelStages funnel={data.funnel} />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Geräte" />
          <HBarList
            rows={data.devices.map((d) => ({
              label: d.bucket === "mobile" ? "Mobil" : "Desktop",
              value: d.sessions,
            }))}
            color="var(--color-primary)"
          />
        </div>
      </div>

      <DualLineChart
        title="Sitzungen & Buchungen pro Tag"
        data={data.daily}
        primaryKey="sessions"
        secondaryKey="conversions"
        primaryLabel="Sitzungen"
        secondaryLabel="Buchungen"
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle
            title="Gewünschte Uhrzeiten"
            hint="Top 15"
          />
          <HBarList
            rows={data.requestedTimes.map((r) => ({
              label: r.time,
              value: r.count,
            }))}
            color="var(--color-status-confirmed)"
          />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Gewünschte Daten" hint="Top 15" />
          <HBarList
            rows={data.requestedDates.map((r) => ({
              label: formatDateLong(r.date),
              value: r.count,
            }))}
            color="var(--color-tertiary)"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Personenanzahl (gewählt)" />
          <VBarChart
            rows={partySizeRows}
            color="var(--color-primary)"
            unit=" Personen"
          />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Top Quellen" hint="Referrer" />
          <HBarList
            rows={data.referrers.map((r) => ({
              label: r.referrer,
              value: r.sessions,
            }))}
            color="var(--color-tertiary)"
          />
        </div>
      </div>
    </>
  );
}

function LoyaltyView({ data }: { data: LoyaltyResponse }) {
  if (!data.hasProgram) {
    return (
      <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-8 text-center">
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Es ist noch kein Treueprogramm eingerichtet.
        </p>
        <a
          href="/admin/loyalty"
          className="inline-block mt-3 text-xs font-medium text-[var(--color-primary)] hover:underline"
        >
          Treueprogramm einrichten →
        </a>
      </div>
    );
  }

  const program = data.program!;
  const cards = data.cards!;
  const tx = data.transactions!;
  const daily = data.daily ?? [];
  const topGuests = data.topGuests ?? [];
  const rewards = data.rewards ?? [];
  const rewardRedemptions = data.rewardRedemptions ?? [];

  const isPoints = program.mode === "points";
  const unitPlural =
    program.unitNamePlural ?? (isPoints ? "Punkte" : "Stempel");

  return (
    <>
      <div className="bg-[var(--color-surface-container-low)] rounded-xl px-4 sm:px-7 py-5 sm:py-6 grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-4 sm:gap-6">
        <Kpi
          label="Karten gesamt"
          value={cards.total}
          sub={`${cards.active} aktiv`}
          accent="var(--color-primary)"
        />
        <Kpi
          label="Neue Karten"
          value={cards.newInRange}
          sub="im Zeitraum"
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label={`Gesammelte ${unitPlural}`}
          value={tx.earn.delta}
          sub={`${tx.earn.count} Vorgänge`}
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Einlösungen"
          value={tx.redeem.count}
          sub={`Ø ${
            tx.redeem.count > 0
              ? Math.round(Math.abs(tx.redeem.delta) / tx.redeem.count)
              : 0
          } ${unitPlural}/Einl.`}
          accent="var(--color-status-cancelled)"
        />
        <Kpi
          label={isPoints ? "Punkte-Stand" : "Stempel-Stand"}
          value={isPoints ? cards.totalPoints : cards.totalStamps}
          sub="Saldo aller Karten"
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label="Programm"
          value={program.active ? "Aktiv" : "Pause"}
          sub={
            isPoints
              ? `${program.pointsPerVisit} ${unitPlural}/Besuch`
              : `${program.stampsRequired} ${unitPlural} → Belohnung`
          }
          accent={
            program.active
              ? "var(--color-primary)"
              : "var(--color-outline)"
          }
        />
      </div>

      <DualLineChart
        title="Aktivität pro Tag"
        data={daily}
        primaryKey="earn"
        secondaryKey="redeem"
        primaryLabel="Sammeln"
        secondaryLabel="Einlösen"
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Karten-Status" />
          <HBarList
            rows={[
              { label: "Aktiv", value: cards.active },
              { label: "Blockiert", value: cards.blocked },
              { label: "Abgelaufen", value: cards.expired },
            ].filter((r) => r.value > 0)}
            color="var(--color-primary)"
          />
        </div>
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Transaktionen im Zeitraum" />
          <HBarList
            rows={[
              { label: "Sammeln", value: tx.earn.count, sub: `+${tx.earn.delta}` },
              { label: "Einlösen", value: tx.redeem.count, sub: `${tx.redeem.delta}` },
              { label: "Anpassung", value: tx.adjust.count, sub: `${tx.adjust.delta >= 0 ? "+" : ""}${tx.adjust.delta}` },
              { label: "Verfall", value: tx.expire.count, sub: `${tx.expire.delta}` },
            ].filter((r) => r.value > 0)}
            color="var(--color-tertiary)"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle
            title={`Top-Karten nach ${unitPlural}`}
            hint="Top 10"
          />
          {topGuests.length === 0 ? (
            <p className="text-xs text-[var(--color-outline)] py-4">
              Keine Daten
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-surface-container-low)]">
              {topGuests.map((g, i) => (
                <div
                  key={g.cardId}
                  className="flex items-center gap-4 py-2.5"
                >
                  <span className="w-6 text-xs text-[var(--color-outline)] tabular-nums">
                    {i + 1}.
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[var(--color-on-surface)] truncate">
                      {g.name}
                    </p>
                    <p className="text-[10px] text-[var(--color-outline)] tabular-nums">
                      #{g.cardNumber}
                    </p>
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-[var(--color-on-surface)]">
                    {isPoints ? g.points : g.stamps}{" "}
                    <span className="text-[var(--color-outline)] font-normal">
                      {unitPlural}
                    </span>
                  </span>
                  <span className="text-[10px] text-[var(--color-outline)] tabular-nums w-16 text-right">
                    {g.redeemed} eingelöst
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle title="Top-Belohnungen" hint="im Zeitraum" />
          <HBarList
            rows={rewardRedemptions.map((r) => ({
              label: r.title,
              value: r.count,
            }))}
            color="var(--color-status-confirmed)"
          />
        </div>
      </div>

      {rewards.length > 0 && (
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle
            title="Konfigurierte Belohnungen"
            hint={`${rewards.filter((r) => r.active).length} aktiv`}
          />
          <div className="divide-y divide-[var(--color-surface-container-low)]">
            {rewards.map((r) => (
              <div
                key={r.id}
                className="flex items-center gap-4 py-2.5"
              >
                <span
                  className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    r.active
                      ? "bg-[var(--color-status-confirmed)]"
                      : "bg-[var(--color-outline)]",
                  )}
                />
                <span className="flex-1 text-sm font-medium text-[var(--color-on-surface)] truncate">
                  {r.title}
                </span>
                <span className="text-xs text-[var(--color-on-surface-variant)] tabular-nums">
                  {r.cost} {unitPlural}
                </span>
                <span className="text-[10px] text-[var(--color-outline)] uppercase tracking-wider w-20 text-right">
                  {r.kind === "coupon"
                    ? "Coupon"
                    : r.kind === "threshold"
                      ? "Schwelle"
                      : "Punkte"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export default function AnalyticsPage() {
  const [tab, setTab] = useState<Tab>("reservations");
  const [preset, setPreset] = useState<Preset>("30");
  const initial = rangeFromPreset("30")!;
  const [from, setFrom] = useState<string>(initial.from);
  const [to, setTo] = useState<string>(initial.to);

  const [reservations, setReservations] = useState<AnalyticsResponse | null>(null);
  const [funnel, setFunnel] = useState<FunnelResponse | null>(null);
  const [loyalty, setLoyalty] = useState<LoyaltyResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const fetcher =
      tab === "reservations"
        ? api.admin.getAnalytics(from, to).then((d) => {
            if (!cancelled) setReservations(d);
          })
        : tab === "funnel"
          ? api.admin.getAnalyticsFunnel(from, to).then((d) => {
              if (!cancelled) setFunnel(d);
            })
          : api.admin.getAnalyticsLoyalty(from, to).then((d) => {
              if (!cancelled) setLoyalty(d);
            });

    fetcher
      .catch((e: Error) => {
        if (!cancelled) setError(e.message || "Fehler beim Laden");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab, from, to]);

  const setRange = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") {
      const r = rangeFromPreset(p)!;
      setFrom(r.from);
      setTo(r.to);
    }
  };

  const currentData =
    tab === "reservations"
      ? reservations
      : tab === "funnel"
        ? funnel
        : loyalty;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Analytics" />

      <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 flex flex-col gap-6">
        {/* Tab bar */}
        <div className="border-b border-[var(--color-surface-container)] -mx-4 sm:-mx-8 px-4 sm:px-8">
          <div className="flex gap-1">
            {(
              [
                ["reservations", "Reservierungen"],
                ["funnel", "Buchungs-Funnel"],
                ["loyalty", "Treueprogramm"],
              ] as [Tab, string][]
            ).map(([t, label]) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cn(
                  "px-4 py-2.5 text-sm font-medium border-b-2 transition-colors -mb-px",
                  tab === t
                    ? "border-[var(--color-primary)] text-[var(--color-on-surface)]"
                    : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Range selector */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex bg-[var(--color-surface-container-low)] rounded-md p-1">
            {(
              [
                ["7", "7 Tage"],
                ["30", "30 Tage"],
                ["90", "90 Tage"],
                ["custom", "Eigener Zeitraum"],
              ] as [Preset, string][]
            ).map(([p, label]) => (
              <button
                key={p}
                onClick={() => setRange(p)}
                className={cn(
                  "px-3 py-1.5 rounded text-xs font-medium transition-colors",
                  preset === p
                    ? "bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)] shadow-sm"
                    : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={from}
                max={to}
                onChange={(e) => setFrom(e.target.value)}
                className="px-2 py-1.5 rounded border border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
              />
              <span className="text-[var(--color-outline)]">–</span>
              <input
                type="date"
                value={to}
                min={from}
                max={isoDate(new Date())}
                onChange={(e) => setTo(e.target.value)}
                className="px-2 py-1.5 rounded border border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
              />
            </div>
          )}
        </div>

        {loading && !currentData ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div className="flex-1 flex items-center justify-center">
            <p className="text-sm text-[var(--color-error)]">{error}</p>
          </div>
        ) : tab === "reservations" && reservations ? (
          <ReservationsView data={reservations} />
        ) : tab === "funnel" && funnel ? (
          <FunnelView data={funnel} />
        ) : tab === "loyalty" && loyalty ? (
          <LoyaltyView data={loyalty} />
        ) : null}
      </main>
    </div>
  );
}
