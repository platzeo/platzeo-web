"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Charts of the platform overview: plain inline SVG in the app's own colours.
 * Every chart has the rows it is made of as a list next to it, so nothing is
 * readable through the chart alone.
 */

/** Series colours: the brand green carries the main series, slate grey the second. */
export const SERIES_PRIMARY = "var(--color-primary)";
export const SERIES_SECONDARY = "var(--color-outline)";

const GRID = "var(--color-surface-container-high)";
const TEXT = "var(--color-on-surface)";
const MUTED = "var(--color-on-surface-variant)";

export interface ColumnSeries {
  name: string;
  color: string;
}

export interface ColumnDatum {
  key: string;
  /** Tick label under the column. */
  tick: string;
  /** Heading of the readout, e.g. "KW 41, ab 05.10.2026". */
  title: string;
  /** One value per series, in series order. */
  values: number[];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Upper end of the axis and its tick step, in whole numbers. */
function axisFor(max: number): { top: number; step: number } {
  if (max <= 4) return { top: Math.max(max, 1), step: 1 };
  const step = max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 5 / 10) * 10;
  return { top: Math.ceil(max / step) * step, step };
}

/** A column with a rounded top and a square foot on the baseline. */
function columnPath(x: number, y: number, w: number, h: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return [
    `M${x},${y + h}`,
    `V${y + r}`,
    r ? `Q${x},${y} ${x + r},${y}` : "",
    `H${x + w - r}`,
    r ? `Q${x + w},${y} ${x + w},${y + r}` : "",
    `V${y + h}`,
    "Z",
  ].join(" ");
}

/**
 * Columns over time, stacked when there is more than one series. Whole
 * numbers only. Hover or focus a column to read its values.
 */
export function ColumnChart({
  data,
  series,
  unit,
  label,
  height = 180,
}: {
  data: ColumnDatum[];
  series: ColumnSeries[];
  /** What is counted, singular and plural: ["Organisation", "Organisationen"]. */
  unit: [string, string];
  /** Accessible name of the chart. */
  label: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const totals = data.map((d) => d.values.reduce((sum, v) => sum + v, 0));
  const max = Math.max(0, ...totals);
  const { top, step } = axisFor(max);

  const margin = { top: 18, right: 4, bottom: 22, left: 24 };
  const plotW = Math.max(0, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;
  const band = data.length > 0 ? plotW / data.length : 0;
  const barW = Math.max(2, Math.min(24, band - 6));
  const y = (value: number) => margin.top + plotH - (value / top) * plotH;

  // Label sparingly: every column when few have a value, else only the tallest.
  const filled = totals.filter((t) => t > 0).length;
  const labelled = (i: number) => totals[i] > 0 && (filled <= 5 || totals[i] === max);
  // Room for one tick label per column? Otherwise every second, counted from the right.
  const everyTick = band >= 26;
  const showTick = (i: number) => everyTick || (data.length - 1 - i) % 2 === 0;

  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);

  // The readout stands beside the column it describes, on the side with more room.
  const TIP_W = 208;
  const activeDatum = active != null ? data[active] : null;
  let tipLeft = 0;
  if (active != null) {
    const cx = margin.left + band * (active + 0.5);
    const beside = cx < width / 2 ? cx + barW / 2 + 10 : cx - barW / 2 - 10 - TIP_W;
    tipLeft = Math.max(0, Math.min(beside, width - TIP_W));
  }

  return (
    <div ref={ref} className="relative w-full max-w-[720px]" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={label} className="block">
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={margin.left}
                x2={width - margin.right}
                y1={y(v)}
                y2={y(v)}
                stroke={GRID}
                strokeWidth={1}
              />
              <text
                x={margin.left - 6}
                y={y(v)}
                dy="0.32em"
                textAnchor="end"
                fontSize={11}
                fill={MUTED}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {v}
              </text>
            </g>
          ))}

          {data.map((d, i) => {
            const cx = margin.left + band * (i + 0.5);
            const x = cx - barW / 2;
            let stacked = 0;
            const lastFilled = d.values.reduce((last, v, s) => (v > 0 ? s : last), -1);
            return (
              <g key={d.key}>
                {d.values.map((value, s) => {
                  if (value <= 0) return null;
                  const yTop = y(stacked + value);
                  const yBottom = y(stacked);
                  stacked += value;
                  // 2px of surface between stacked segments.
                  const gap = s === lastFilled ? 0 : 2;
                  const h = Math.max(1, yBottom - yTop - gap);
                  return (
                    <path
                      key={s}
                      d={columnPath(x, yTop + gap, barW, h, s === lastFilled)}
                      fill={series[s].color}
                      opacity={active == null || active === i ? 1 : 0.55}
                    />
                  );
                })}
                {labelled(i) && (
                  <text
                    x={cx}
                    y={y(totals[i]) - 5}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    fill={TEXT}
                  >
                    {totals[i]}
                  </text>
                )}
                {showTick(i) && (
                  <text x={cx} y={height - 6} textAnchor="middle" fontSize={11} fill={MUTED}>
                    {d.tick}
                  </text>
                )}
                <rect
                  x={margin.left + band * i}
                  y={margin.top}
                  width={band}
                  height={plotH + margin.bottom}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={`${d.title}: ${readout(d, series, unit)}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive((current) => (current === i ? null : current))}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive((current) => (current === i ? null : current))}
                  style={{ outline: "none" }}
                />
              </g>
            );
          })}
          <line
            x1={margin.left}
            x2={width - margin.right}
            y1={y(0)}
            y2={y(0)}
            stroke="var(--color-outline-variant)"
            strokeWidth={1}
          />
        </svg>
      )}

      {activeDatum && (
        <div
          className="pointer-events-none absolute z-10 rounded-md bg-[var(--color-inverse-surface)] px-3 py-2 text-xs text-[var(--color-inverse-on-surface)]"
          style={{ left: tipLeft, top: 0, width: TIP_W }}
        >
          <p className="text-[var(--color-inverse-on-surface-muted)]">{activeDatum.title}</p>
          {series.map((s, index) => (
            <p key={s.name} className="mt-1 flex items-center gap-2">
              <span className="h-0.5 w-3 flex-shrink-0 rounded-full" style={{ background: tipKey(s.color) }} />
              <span className="font-semibold tabular-nums">{activeDatum.values[index] ?? 0}</span>
              <span className="min-w-0 text-[var(--color-inverse-on-surface-muted)]">{s.name}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** On the dark tooltip the brand green is too dark to see; use a light step of it. */
function tipKey(color: string): string {
  return `color-mix(in srgb, ${color} 45%, white)`;
}

function readout(d: ColumnDatum, series: ColumnSeries[], unit: [string, string]): string {
  if (series.length === 1) {
    const n = d.values[0] ?? 0;
    return `${n} ${n === 1 ? unit[0] : unit[1]}`;
  }
  return series.map((s, i) => `${d.values[i] ?? 0} ${s.name}`).join(", ");
}

/** Legend for charts with more than one series: a swatch and the name in text colour. */
export function Legend({ series }: { series: ColumnSeries[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[var(--color-on-surface-variant)]">
      {series.map((s) => (
        <li key={s.name} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: s.color }} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

export type MeterTone = "normal" | "warning" | "stopped";

const METER_FILL: Record<MeterTone, string> = {
  normal: "var(--color-primary)",
  warning: "var(--color-status-pending)",
  stopped: "var(--color-error)",
};

/**
 * Usage against a limit. The track is a light step of the fill colour; the
 * state is always written next to the bar as well.
 */
export function UsageMeter({
  used,
  limit,
  tone,
  label,
}: {
  used: number;
  limit: number;
  tone: MeterTone;
  label: string;
}) {
  const share = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0;
  const fill = METER_FILL[tone];
  return (
    <svg width="100%" height={8} role="img" aria-label={label} className="block">
      <rect width="100%" height={8} rx={4} fill={`color-mix(in srgb, ${fill} 16%, var(--color-surface))`} />
      {share > 0 && <rect width={`${share * 100}%`} height={8} rx={4} fill={fill} />}
    </svg>
  );
}
