import { useRef, useState, type PointerEvent } from "react";
import { ChartLegend } from "./ChartChrome";
import { CHART_WIDTH, SERIES_STYLES, type SeriesColor } from "./chartStyles";
import { formatTick, niceCeil, polylinePoints, scaleLinear, timeTicks } from "./scale";

const H = 120;
const PAD_TOP = 6;
const PAD_BOTTOM = 2;

export interface TimeSeries {
  label: string;
  /** One value per entry of the chart's `times`. */
  values: number[];
  color: SeriesColor;
}

/**
 * Points in time to shade behind the lines — a bucket is shaded wherever its value is above 0, and
 * the hover tooltip names it. Used for the seconds in which requests were dropped, so they line up
 * visually with whatever throughput or latency did at the same moment.
 */
export interface TimeBand {
  /** Legend text, e.g. "Requests dropped". */
  label: string;
  /** One value per entry of the chart's `times`; 0 means "not shaded". */
  values: number[];
  /** Tooltip line for a shaded bucket, e.g. "6 dropped/s". */
  describe: (value: number) => string;
}

/** m:ss — the Run screen's own clock format. */
function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Lines over time, on **one** y-axis anchored at 0. Several series share the axis only when they
 * share a unit (req/s next to failed req/s, p50 next to p99), never two different units on two
 * scales. Ticks at 0 / half / a clean maximum, the time axis marked at a clean step (about every
 * minute, see `timeTicks`) plus its start and end, and a legend whenever there is more than one series.
 *
 * Hovering shows a crosshair with every series' value at that point. The hit area is the whole
 * plot, not the 2px line.
 */
export function TimeSeriesChart({
  times,
  series,
  unit,
  formatValue = (value) => formatTick(value),
  className = "h-[150px]",
  band,
}: {
  /** Seconds since the run started, one per point, ascending. */
  times: number[];
  series: TimeSeries[];
  /** Appended to tooltip values, e.g. "req/s" or "ms". */
  unit: string;
  formatValue?: (value: number) => string;
  className?: string;
  band?: TimeBand;
}) {
  const plotRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const count = times.length;
  const max = niceCeil(Math.max(0, ...series.flatMap((s) => s.values)));
  const x = scaleLinear([0, Math.max(count - 1, 1)], [0, CHART_WIDTH]);
  const y = scaleLinear([0, max], [H - PAD_BOTTOM, PAD_TOP]);
  const ticks = [max, max / 2, 0];

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box || count === 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    setHover(Math.round(ratio * Math.max(count - 1, 0)));
  }

  const hoverLeftPct = hover != null && count > 1 ? (hover / (count - 1)) * 100 : 0;
  // Time marks, as fractions of the plot width. The samples are evenly spaced, so a time's position
  // is linear between the first and last sample. Marks within half a step of either edge lose their
  // label (never their gridline) to the start/end labels, which are always shown.
  const t0 = times[0] ?? 0;
  const tEnd = times[count - 1] ?? 0;
  const span = tEnd - t0;
  const marks = count > 1 && span > 0 ? timeTicks(t0, tEnd).map((t) => ({ t, at: (t - t0) / span })) : [];
  const stepFraction = marks.length > 1 ? marks[1].at - marks[0].at : 1;
  const labelledMarks = marks.filter(({ at }) => at >= stepFraction / 2 && 1 - at >= stepFraction / 2);
  const shaded = band && band.values.some((value) => value > 0) ? band : undefined;
  // Half a point either side, clamped to the plot, so a single shaded second is still visible and
  // neighbouring shaded seconds join into one band.
  const halfStep = count > 1 ? CHART_WIDTH / (count - 1) / 2 : CHART_WIDTH / 2;

  return (
    <div>
      <div className={`flex items-stretch gap-1.5 ${className}`}>
        <div className="flex w-9 flex-none flex-col justify-between pb-0.5 text-right font-mono text-[10px] leading-none text-ink-muted tabular-nums">
          {ticks.map((tick, i) => (
            <span key={i}>{formatTick(tick)}</span>
          ))}
        </div>
        <div
          ref={plotRef}
          className="relative min-w-0 flex-1"
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`${series.map((s) => s.label).join(", ")} over time, 0 to ${formatTick(max)} ${unit}`}
        >
          <svg viewBox={`0 0 ${CHART_WIDTH} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
            {shaded?.values.map((value, i) => {
              if (!(value > 0)) return null;
              const left = Math.max(0, (count > 1 ? x(i) : CHART_WIDTH / 2) - halfStep);
              const right = Math.min(CHART_WIDTH, (count > 1 ? x(i) : CHART_WIDTH / 2) + halfStep);
              return <rect key={`band-${i}`} data-testid="chart-band" x={left} width={right - left} y={0} height={H} className="fill-status-warn" fillOpacity={0.16} />;
            })}
            {ticks.map((tick, i) => (
              <line key={i} x1={0} x2={CHART_WIDTH} y1={y(tick)} y2={y(tick)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            {marks.map(({ t, at }) =>
              at > 0 && at < 1 ? (
                <line key={`t-${t}`} data-testid="time-mark" x1={at * CHART_WIDTH} x2={at * CHART_WIDTH} y1={0} y2={H} className="stroke-border" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
              ) : null,
            )}
            {series.map((s) => (
              <polyline
                key={s.label}
                points={polylinePoints(s.values, x, y)}
                className={`fill-none ${SERIES_STYLES[s.color].stroke}`}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {hover != null && (
              <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="stroke-ink-muted" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            )}
          </svg>
          {hover != null &&
            series.map((s) => (
              // HTML, not SVG: a circle inside a non-uniformly scaled viewBox would render as an oval.
              <span
                key={s.label}
                className={`pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface ${SERIES_STYLES[s.color].dot}`}
                style={{ left: `${hoverLeftPct}%`, top: `${(y(s.values[hover] ?? 0) / H) * 100}%` }}
              />
            ))}
          {hover != null && (
            <div
              className="pointer-events-none absolute top-0 z-10 min-w-[8rem] rounded border border-border-strong bg-surface px-2 py-1.5 text-[11px] shadow-md"
              style={hoverLeftPct > 60 ? { right: `${100 - hoverLeftPct}%`, marginRight: 8 } : { left: `${hoverLeftPct}%`, marginLeft: 8 }}
            >
              <div className="mb-0.5 font-mono text-ink-muted">{formatClock(times[hover])}</div>
              {series.map((s) => (
                <div key={s.label} className="flex items-center gap-1.5 text-ink">
                  <span className={`h-2 w-2 flex-none rounded-full ${SERIES_STYLES[s.color].dot}`} />
                  <span className="text-ink-muted">{s.label}</span>
                  <span className="ml-auto pl-2 font-mono tabular-nums">
                    {formatValue(s.values[hover] ?? 0)} {unit}
                  </span>
                </div>
              ))}
              {shaded && (shaded.values[hover] ?? 0) > 0 && (
                <div className="mt-0.5 flex items-center gap-1.5 text-status-warn">
                  <span className="h-2 w-2 flex-none rounded-[2px] bg-status-warn" />
                  <span>{shaded.describe(shaded.values[hover] ?? 0)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {count > 0 && (
        <div className="relative ml-[2.625rem] h-3.5 font-mono text-[10px] leading-[14px] text-ink-muted tabular-nums">
          <span className="absolute left-0">{formatClock(t0)}</span>
          {labelledMarks.map(({ t, at }) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: `${at * 100}%` }}>
              {formatClock(t)}
            </span>
          ))}
          {count > 1 && <span className="absolute right-0">{formatClock(tEnd)}</span>}
        </div>
      )}
      {(series.length > 1 || shaded) && <ChartLegend entries={series.map((s) => ({ label: s.label, color: s.color }))} band={shaded?.label} />}
    </div>
  );
}
