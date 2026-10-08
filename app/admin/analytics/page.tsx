"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { useAccess } from "@/components/access-provider";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { cn } from "@/lib/utils";
import { todayStr } from "@/lib/dates";
import {
  MAX_ANALYTICS_DAYS,
  axisTickIndexes,
  boundedRange,
  pickerLimits,
  presetRange,
  rangeLength,
  valueTicks,
} from "@/lib/analytics/days";
import {
  formatAverage,
  formatDayLong,
  formatDayShort,
  formatDuration,
  formatHours,
  formatNumber,
  formatPercent,
  formatSigned,
} from "@/lib/analytics/format";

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
  /** The role may not see guests: `topGuests` is empty on purpose. */
  guestsHidden?: boolean;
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
  /** The role may not see guests: `topGuests` is empty on purpose. */
  guestsHidden?: boolean;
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

const HIDDEN_GUESTS = "Gästenamen sehen nur Rollen mit Zugriff auf die Gästeliste.";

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
    <div className="flex items-start gap-3 min-w-0">
      <div
        className="w-[3px] self-stretch rounded-full flex-shrink-0"
        style={{ backgroundColor: accent }}
      />
      <div className="min-w-0">
        <p className="font-display text-2xl sm:text-[1.75rem] font-semibold leading-none text-[var(--color-on-surface)] break-words">
          {typeof value === "number" ? formatNumber(value) : value}
        </p>
        <p className="text-xs font-medium text-[var(--color-on-surface-variant)] mt-2">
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
    <div className="flex items-baseline justify-between gap-3 mb-3">
      <h2 className="text-sm font-semibold text-[var(--color-on-surface)]">
        {title}
      </h2>
      {hint && (
        <span className="text-xs text-[var(--color-outline)] flex-shrink-0">{hint}</span>
      )}
    </div>
  );
}

// ── Daily charts ────────────────────────────────────────────────────
//
// The drawing is as wide as its container in real pixels (it used to be a
// fixed 720 units scaled to fit, which made the labels 16 px tall on a wide
// screen and 7 px on a phone, behind a sideways scroll). The number of day
// labels follows the width, so they never touch.

const CHART_PAD = { left: 40, right: 22, top: 12, bottom: 26 };
/** Room one day label ("08.10.") needs, with air around it. */
const DAY_LABEL_WIDTH = 62;
/** More labels than this only make a wide chart busy. */
const MAX_DAY_LABELS = 8;

function useChartFrame(count: number, maxValue: number) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(Math.round(entries[0].contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const W = width;
  const H = Math.round(Math.min(300, Math.max(180, (width || 720) / 3.6)));
  const innerW = Math.max(0, W - CHART_PAD.left - CHART_PAD.right);
  const innerH = H - CHART_PAD.top - CHART_PAD.bottom;
  const yTicks = valueTicks(maxValue);
  const top = yTicks[yTicks.length - 1] || 1;
  const stepX = count > 1 ? innerW / (count - 1) : 0;
  // A single day sits in the middle instead of on the left edge.
  const xAt = (i: number) => (count > 1 ? CHART_PAD.left + i * stepX : CHART_PAD.left + innerW / 2);
  const yAt = (value: number) => CHART_PAD.top + innerH - (value / top) * innerH;
  const xTicks = axisTickIndexes(count, Math.min(MAX_DAY_LABELS, Math.floor(innerW / DAY_LABEL_WIDTH)));
  const baseline = CHART_PAD.top + innerH;

  const handleMove = (clientX: number) => {
    const el = containerRef.current;
    if (!el || count === 0 || W === 0) return;
    const x = clientX - el.getBoundingClientRect().left;
    if (count === 1) {
      setHoverIdx(x >= CHART_PAD.left && x <= CHART_PAD.left + innerW ? 0 : null);
      return;
    }
    if (x < CHART_PAD.left - stepX / 2 || x > CHART_PAD.left + innerW + stepX / 2) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round((x - CHART_PAD.left) / Math.max(stepX, 1));
    setHoverIdx(Math.max(0, Math.min(count - 1, idx)));
  };

  const hover = hoverIdx !== null && hoverIdx < count ? hoverIdx : null;
  const containerProps = {
    ref: containerRef,
    className: "relative w-full",
    style: { height: H },
    onMouseMove: (e: React.MouseEvent) => handleMove(e.clientX),
    onMouseLeave: () => setHoverIdx(null),
    onTouchStart: (e: React.TouchEvent) => handleMove(e.touches[0].clientX),
    onTouchMove: (e: React.TouchEvent) => handleMove(e.touches[0].clientX),
    onTouchEnd: () => setHoverIdx(null),
  };

  return { ready: W > 0, W, H, innerW, innerH, yTicks, xTicks, xAt, yAt, baseline, hover, containerProps };
}

type ChartFrame = ReturnType<typeof useChartFrame>;

/** Grid lines with their values and the day labels under the drawing. */
function ChartAxes({ frame, dates }: { frame: ChartFrame; dates: string[] }) {
  return (
    <>
      {frame.yTicks.map((value) => {
        const y = frame.yAt(value);
        return (
          <g key={value}>
            <line
              x1={CHART_PAD.left}
              x2={CHART_PAD.left + frame.innerW}
              y1={y}
              y2={y}
              stroke="var(--color-surface-container)"
              strokeWidth={1}
            />
            <text
              x={CHART_PAD.left - 8}
              y={y + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--color-outline)"
            >
              {formatNumber(value)}
            </text>
          </g>
        );
      })}
      {frame.xTicks.map((i) => (
        <text
          key={dates[i]}
          data-axis-x=""
          x={frame.xAt(i)}
          y={frame.H - 6}
          textAnchor="middle"
          fontSize={11}
          fill="var(--color-outline)"
        >
          {formatDayShort(dates[i])}
        </text>
      ))}
    </>
  );
}

function ChartHoverLine({ frame }: { frame: ChartFrame }) {
  if (frame.hover === null) return null;
  const x = frame.xAt(frame.hover);
  return (
    <line
      x1={x}
      x2={x}
      y1={CHART_PAD.top}
      y2={frame.baseline}
      stroke="var(--color-primary)"
      strokeWidth={1}
      strokeDasharray="3 3"
      opacity={0.5}
    />
  );
}

function ChartTooltip({
  frame,
  top,
  date,
  children,
}: {
  frame: ChartFrame;
  /** Vertical position in pixels; the middle of the drawing when left out. */
  top?: number;
  date: string;
  children: React.ReactNode;
}) {
  if (frame.hover === null) return null;
  const x = frame.xAt(frame.hover);
  const onLeft = x > frame.W * 0.6;
  return (
    <div
      className={cn(
        "absolute z-10 pointer-events-none bg-[var(--color-inverse-surface)] text-[var(--color-inverse-on-surface)] rounded-md shadow-lg px-3 py-2 text-xs whitespace-nowrap",
        "transform -translate-y-1/2",
        onLeft ? "-translate-x-full" : ""
      )}
      style={{
        left: x + (onLeft ? -10 : 10),
        top: top ?? CHART_PAD.top + frame.innerH / 2,
      }}
    >
      <p className="font-semibold mb-1 opacity-80">{formatDayLong(date)}</p>
      {children}
    </div>
  );
}

function TooltipRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="opacity-80">{label}</span>
      <span className="font-semibold tabular-nums">{formatNumber(value)}</span>
    </div>
  );
}

function DailyChart({ data }: { data: DailyPoint[] }) {
  const max = Math.max(0, ...data.map((d) => d.covers));
  const frame = useChartFrame(data.length, max);
  const coords = data.map((d, i) => ({ x: frame.xAt(i), y: frame.yAt(d.covers) }));
  const points = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const areaPath =
    data.length > 1
      ? `M ${coords[0].x},${frame.baseline} L ${points} L ${coords[coords.length - 1].x},${frame.baseline} Z`
      : "";
  const hover = frame.hover !== null ? data[frame.hover] : null;
  const hoverPoint = frame.hover !== null ? coords[frame.hover] : null;

  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
      <SectionTitle title="Gäste pro Tag" hint={`Höchstwert ${formatNumber(max)}`} />
      <div {...frame.containerProps} data-chart="daily">
        {frame.ready && (
          <svg
            width={frame.W}
            height={frame.H}
            viewBox={`0 0 ${frame.W} ${frame.H}`}
            className="absolute inset-0"
            role="img"
            aria-label={`Gäste pro Tag, ${data.length} Tage, höchstens ${formatNumber(max)} an einem Tag`}
          >
            <ChartAxes frame={frame} dates={data.map((d) => d.date)} />
            {areaPath && (
              <path d={areaPath} fill="var(--color-primary)" opacity={0.12} />
            )}
            {data.length > 1 ? (
              <polyline
                points={points}
                fill="none"
                stroke="var(--color-primary)"
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : (
              coords.map((c) => (
                <circle key={c.x} cx={c.x} cy={c.y} r={3.5} fill="var(--color-primary)" />
              ))
            )}
            <ChartHoverLine frame={frame} />
          </svg>
        )}

        {hoverPoint && (
          <div
            className="absolute w-2.5 h-2.5 rounded-full bg-[var(--color-primary)] ring-2 ring-[var(--color-surface-container-lowest)] pointer-events-none -translate-x-1/2 -translate-y-1/2"
            style={{ left: hoverPoint.x, top: hoverPoint.y }}
          />
        )}

        {hover && hoverPoint && (
          <ChartTooltip frame={frame} date={hover.date} top={hoverPoint.y}>
            <TooltipRow label="Gäste" value={hover.covers} />
            <TooltipRow label="Reservierungen" value={hover.reservations} />
            {(hover.cancelled > 0 || hover.noShow > 0) && (
              <>
                <div className="border-t border-white/10 my-1" />
                {hover.cancelled > 0 && (
                  <TooltipRow label="Storniert" value={hover.cancelled} />
                )}
                {hover.noShow > 0 && (
                  <TooltipRow label="No-Shows" value={hover.noShow} />
                )}
              </>
            )}
          </ChartTooltip>
        )}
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
  const max = Math.max(
    0,
    ...data.map((d) =>
      Math.max(Number(d[primaryKey]) || 0, Number(d[secondaryKey]) || 0),
    ),
  );
  const frame = useChartFrame(data.length, max);
  const coordsFor = (key: string) =>
    data.map((d, i) => ({ x: frame.xAt(i), y: frame.yAt(Number(d[key]) || 0) }));
  const primaryCoords = coordsFor(primaryKey);
  const secondaryCoords = coordsFor(secondaryKey);
  const primaryPts = primaryCoords.map((c) => `${c.x},${c.y}`).join(" ");
  const secondaryPts = secondaryCoords.map((c) => `${c.x},${c.y}`).join(" ");
  const hover = frame.hover !== null ? data[frame.hover] : null;

  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <h2 className="text-sm font-semibold text-[var(--color-on-surface)]">
          {title}
        </h2>
        <div className="flex items-center gap-3 text-xs">
          {/* The key shows the lines as they are drawn: solid and dashed. */}
          <span className="flex items-center gap-1.5 text-[var(--color-on-surface-variant)]">
            <span aria-hidden="true" className="w-4 border-t-2 border-[var(--color-primary)]" />
            {primaryLabel}
          </span>
          <span className="flex items-center gap-1.5 text-[var(--color-on-surface-variant)]">
            <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-[var(--color-status-confirmed)]" />
            {secondaryLabel}
          </span>
        </div>
      </div>
      <div {...frame.containerProps} data-chart="daily">
        {frame.ready && (
          <svg
            width={frame.W}
            height={frame.H}
            viewBox={`0 0 ${frame.W} ${frame.H}`}
            className="absolute inset-0"
            role="img"
            aria-label={`${title}, ${data.length} Tage`}
          >
            <ChartAxes frame={frame} dates={data.map((d) => d.date)} />
            {data.length > 1 ? (
              <>
                <polyline
                  points={primaryPts}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <polyline
                  points={secondaryPts}
                  fill="none"
                  stroke="var(--color-status-confirmed)"
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray="4 3"
                />
              </>
            ) : (
              <>
                {primaryCoords.map((c) => (
                  <circle key={`p${c.x}`} cx={c.x} cy={c.y} r={3.5} fill="var(--color-primary)" />
                ))}
                {secondaryCoords.map((c) => (
                  <circle key={`s${c.x}`} cx={c.x} cy={c.y} r={3.5} fill="var(--color-status-confirmed)" />
                ))}
              </>
            )}
            <ChartHoverLine frame={frame} />
          </svg>
        )}

        {hover && (
          <ChartTooltip frame={frame} date={hover.date}>
            <TooltipRow label={primaryLabel} value={Number(hover[primaryKey]) || 0} />
            <TooltipRow label={secondaryLabel} value={Number(hover[secondaryKey]) || 0} />
          </ChartTooltip>
        )}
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
                    {formatNumber(r.value)}
                    <span className="text-[var(--color-outline)] ml-1.5">
                      · {formatPercent(pct, 0)}
                    </span>
                  </>
                ) : (
                  <>
                    {formatNumber(r.value)}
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
                  "text-[10px] font-medium tabular-nums transition-opacity",
                  isHover
                    ? "text-[var(--color-on-surface)] opacity-100"
                    : "text-[var(--color-on-surface-variant)] opacity-70"
                )}
              >
                {r.value ? formatNumber(r.value) : ""}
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
            {formatNumber(hover.value)}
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
                {formatNumber(value)}
                <span className="text-[var(--color-outline)] ml-1.5">
                  · {formatPercent(totalPct, 0)}
                </span>
                {stepDrop !== null && stepDrop > 0 && (
                  <span className="text-[var(--color-error)] ml-1.5">
                    {formatPercent(-stepDrop, 0)}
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
              {formatNumber(funnel.submit_failed)}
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
          sub: `${formatNumber(s.covers)} Gäste`,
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
          sub={`${formatAverage(data.totals.avgPartySize)} pro Buchung`}
          accent="var(--color-primary)"
        />
        <Kpi
          label="Reservierungen"
          value={data.totals.reservations}
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Stornoquote"
          value={formatPercent(data.totals.cancellationRate)}
          sub={`${formatNumber(data.totals.cancelled)} storniert`}
          accent="var(--color-status-cancelled)"
        />
        <Kpi
          label="No-Show-Quote"
          value={formatPercent(data.totals.noShowRate)}
          sub={`${formatNumber(data.totals.noShow)} No-Shows`}
          accent="var(--color-error)"
        />
        <Kpi
          label="Vorlauf"
          value={formatHours(data.totals.avgLeadTimeHours)}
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
          <SectionTitle title="Statusverteilung" />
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
                        {formatNumber(r.value)}
                        <span className="text-[var(--color-outline)] ml-1.5">
                          · {formatPercent(pct, 0)}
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
          <VBarChart rows={hourRows} color="var(--color-primary)" unit=" Uhr" />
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
          hint={data.guestsHidden ? undefined : `${data.topGuests.length} im Zeitraum`}
        />
        {data.guestsHidden ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] py-2">
            {HIDDEN_GUESTS}
          </p>
        ) : data.topGuests.length === 0 ? (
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
                  {formatNumber(g.visits)} Besuche
                </span>
                <span className="text-xs text-[var(--color-outline)] tabular-nums w-20 text-right">
                  {formatNumber(g.covers)} Gäste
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
          sub={`${formatNumber(data.funnel.submit_failed)} Fehler`}
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label="Conversion"
          value={formatPercent(data.totals.conversionRate)}
          sub="Sitzung → Buchung"
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Abbruch"
          value={formatPercent(
            100 - Math.round((data.totals.conversions / Math.max(1, data.totals.sessions)) * 100),
            0,
          )}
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
            hint={`${formatNumber(data.funnel.view)} Sitzungen`}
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
        title="Sitzungen und Buchungen pro Tag"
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
              label: formatDayLong(r.date),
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
  const { can } = useAccess();
  if (!data.hasProgram) {
    return (
      <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-8 text-center">
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Es ist noch kein Treueprogramm eingerichtet.
        </p>
        {/* Setting one up needs its own permission; the others only read here. */}
        {can("loyalty.manage") && (
          <Link
            href="/admin/loyalty"
            className="inline-flex items-center min-h-11 mt-1 text-sm font-medium text-[var(--color-primary)] hover:underline"
          >
            Treueprogramm einrichten
          </Link>
        )}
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
          sub={`${formatNumber(cards.active)} aktiv`}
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
          sub={`${formatNumber(tx.earn.count)} Vorgänge`}
          accent="var(--color-tertiary)"
        />
        <Kpi
          label="Einlösungen"
          value={tx.redeem.count}
          sub={`${formatAverage(
            tx.redeem.count > 0 ? Math.abs(tx.redeem.delta) / tx.redeem.count : 0,
            0,
          )} ${unitPlural} je Einlösung`}
          accent="var(--color-status-cancelled)"
        />
        <Kpi
          label={isPoints ? "Punktestand" : "Stempelstand"}
          value={isPoints ? cards.totalPoints : cards.totalStamps}
          sub="Saldo aller Karten"
          accent="var(--color-status-confirmed)"
        />
        <Kpi
          label="Programm"
          value={program.active ? "Aktiv" : "Pause"}
          sub={
            isPoints
              ? `${formatNumber(program.pointsPerVisit)} ${unitPlural} je Besuch`
              : `${formatNumber(program.stampsRequired)} ${unitPlural} bis zur Belohnung`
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
          <SectionTitle title="Kartenstatus" />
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
              { label: "Sammeln", value: tx.earn.count, sub: formatSigned(tx.earn.delta) },
              { label: "Einlösen", value: tx.redeem.count, sub: formatSigned(tx.redeem.delta) },
              { label: "Anpassung", value: tx.adjust.count, sub: formatSigned(tx.adjust.delta) },
              { label: "Verfall", value: tx.expire.count, sub: formatSigned(tx.expire.delta) },
            ].filter((r) => r.value > 0)}
            color="var(--color-tertiary)"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-4 sm:p-5">
          <SectionTitle
            title={`Top-Karten nach ${unitPlural}`}
            hint={data.guestsHidden ? undefined : "Top 10"}
          />
          {data.guestsHidden ? (
            <p className="text-sm text-[var(--color-on-surface-variant)] py-2">
              {HIDDEN_GUESTS}
            </p>
          ) : topGuests.length === 0 ? (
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
                    <p className="text-xs text-[var(--color-outline)] tabular-nums truncate">
                      {g.cardNumber}
                    </p>
                  </div>
                  <span className="text-xs font-semibold tabular-nums text-[var(--color-on-surface)]">
                    {formatNumber(isPoints ? g.points : g.stamps)}{" "}
                    <span className="text-[var(--color-outline)] font-normal">
                      {unitPlural}
                    </span>
                  </span>
                  <span className="text-xs text-[var(--color-outline)] tabular-nums w-20 text-right flex-shrink-0">
                    {formatNumber(g.redeemed)} eingelöst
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
                  {formatNumber(r.cost)} {unitPlural}
                </span>
                <span className="text-xs text-[var(--color-outline)] w-20 text-right">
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

const TABS: [Tab, string][] = [
  ["reservations", "Reservierungen"],
  ["funnel", "Buchungs-Funnel"],
  ["loyalty", "Treueprogramm"],
];

const PRESETS: [Preset, string][] = [
  ["7", "7 Tage"],
  ["30", "30 Tage"],
  ["90", "90 Tage"],
  ["custom", "Eigener Zeitraum"],
];

export default function AnalyticsPage() {
  const [tab, setTab] = useState<Tab>("reservations");
  const [preset, setPreset] = useState<Preset>("30");
  // The restaurant's today (Europe/Berlin), never the day of the browser.
  const [range, setRangeState] = useState(() => presetRange(30, todayStr()));
  const { from, to } = range;
  /** Which field the page moved to keep a custom range inside the limit. */
  const [moved, setMoved] = useState<"from" | "to" | null>(null);

  const [reservations, setReservations] = useState<AnalyticsResponse | null>(null);
  const [funnel, setFunnel] = useState<FunnelResponse | null>(null);
  const [loyalty, setLoyalty] = useState<LoyaltyResponse | null>(null);

  // The request the page is showing or waiting for, and how the last one
  // ended. "Loading" is every moment in which the two differ.
  const requestKey = `${tab}|${from}|${to}`;
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const loading = settled?.key !== requestKey;
  const error = settled?.key === requestKey ? settled.error : null;

  useEffect(() => {
    let cancelled = false;
    const key = `${tab}|${from}|${to}`;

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
      .then(() => {
        if (!cancelled) setSettled({ key, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setSettled({
            key,
            error: adminErrorMessage(e, "Die Auswertung konnte nicht geladen werden. Bitte versuchen Sie es erneut."),
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [tab, from, to]);

  const choosePreset = (p: Preset) => {
    setPreset(p);
    setMoved(null);
    if (p !== "custom") setRangeState(presetRange(parseInt(p, 10), todayStr()));
  };

  const changeDay = (field: "from" | "to", value: string) => {
    const next = boundedRange(range, field, value, todayStr());
    // An emptied field: keep the range until a whole day is entered.
    if (!next) return;
    const other = field === "from" ? "to" : "from";
    setMoved(next[other] !== range[other] ? other : null);
    setRangeState(next);
  };

  const limits = pickerLimits(range, todayStr());
  const dateInput =
    "min-h-11 px-2 rounded border border-[var(--color-surface-container)] bg-[var(--color-surface-container-lowest)] text-sm text-[var(--color-on-surface)]";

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
        <div className="border-b border-[var(--color-surface-container)] -mx-4 sm:-mx-8 px-2 sm:px-8 overflow-x-auto">
          <div className="flex gap-0 sm:gap-1" role="tablist" aria-label="Auswertung">
            {TABS.map(([t, label]) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "min-h-11 px-2.5 sm:px-4 py-2.5 text-[13px] sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors -mb-px",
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
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
          <div
            className="inline-flex self-start max-w-full bg-[var(--color-surface-container-low)] rounded-md p-1"
            role="group"
            aria-label="Zeitraum"
          >
            {PRESETS.map(([p, label]) => (
              <button
                key={p}
                type="button"
                aria-pressed={preset === p}
                onClick={() => choosePreset(p)}
                className={cn(
                  "min-h-11 px-2.5 sm:px-3 rounded text-xs font-medium whitespace-nowrap transition-colors",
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
            <div className="flex flex-col gap-1 lg:items-end">
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  aria-label="Beginn des Zeitraums"
                  value={from}
                  min={limits.from.min}
                  max={limits.from.max}
                  onChange={(e) => changeDay("from", e.target.value)}
                  className={dateInput}
                />
                <span className="text-[var(--color-outline)]">–</span>
                <input
                  type="date"
                  aria-label="Ende des Zeitraums"
                  value={to}
                  min={limits.to.min}
                  max={limits.to.max}
                  onChange={(e) => changeDay("to", e.target.value)}
                  className={dateInput}
                />
              </div>
              <p className="text-xs text-[var(--color-on-surface-variant)]" aria-live="polite">
                {formatNumber(rangeLength(range))} {rangeLength(range) === 1 ? "Tag" : "Tage"} gewählt, möglich sind
                höchstens {MAX_ANALYTICS_DAYS}.
                {moved && (
                  <>
                    {" "}
                    {moved === "to" ? "Das Ende" : "Der Beginn"} wurde angepasst.
                  </>
                )}
              </p>
            </div>
          )}
        </div>

        {loading && !currentData ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
          </div>
        ) : error ? (
          <div className="flex-1 flex items-center justify-center">
            <p role="alert" className="text-sm text-[var(--color-error)] text-center max-w-md">{error}</p>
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
