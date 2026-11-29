import { useState, type ReactNode } from "react";
import { logDomain, logTicks, scaleLog } from "./scale";

/** The seven numbers one box is drawn from, in one unit (the caller's — ms for latency). */
export interface BoxStats {
  min: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  p99: number;
  max: number;
}

export interface BoxPlotRow {
  key: string;
  /** Printed above the row's box, wrapping rather than truncating. */
  label: ReactNode;
  stats: BoxStats;
  /** Screen-reader description of the row. */
  description: string;
}

const pct = (fraction: number) => `${fraction * 100}%`;

/**
 * Horizontal box plots on one shared **log** axis, one row each: a whisker from min to max, a box
 * over the middle half (p25–p75), a line at the median (p50), and ticks at p95 and p99 in the
 * latency-percentile ramp (`--color-chart-p95/p99`), so the tail is visible as well as the typical
 * request. Log, because latency spans orders of magnitude: on a linear axis a 3-second max squeezes
 * a 30 ms box into a few pixels.
 *
 * HTML rather than SVG, like `ColumnChart`, so marks keep real pixel widths at any container width.
 * Hovering a row reports it through `renderDetail` (the first row when nothing is hovered), which
 * is where the caller prints the exact numbers.
 */
export function BoxPlot<Row extends BoxPlotRow>({
  rows,
  formatTick,
  renderDetail,
}: {
  rows: Row[];
  formatTick: (value: number) => string;
  renderDetail?: (row: Row) => ReactNode;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const domain = logDomain(rows.flatMap((row) => [row.stats.min, row.stats.p25, row.stats.max]));
  const x = scaleLog(domain);
  const ticks = logTicks(domain);
  const detailRow = rows.find((row) => row.key === hover) ?? rows[0];

  return (
    <div>
      <div className="space-y-1.5">
        {rows.map((row) => {
          const { stats } = row;
          const dim = hover !== null && hover !== row.key;
          return (
            <div
              key={row.key}
              onPointerEnter={() => setHover(row.key)}
              onPointerLeave={() => setHover((current) => (current === row.key ? null : current))}
              className={dim ? "opacity-50" : undefined}
            >
              <div className="text-[11.5px] leading-tight text-ink">{row.label}</div>
              <div role="img" aria-label={row.description} className="relative mt-0.5 h-5">
                {ticks.map((tick) => (
                  <div key={tick} className="absolute inset-y-0 w-px bg-border" style={{ left: pct(x(tick)) }} />
                ))}
                {/* Whisker, min to max, with end caps. */}
                <div className="absolute top-1/2 h-px bg-ink-muted" style={{ left: pct(x(stats.min)), width: pct(x(stats.max) - x(stats.min)) }} />
                <div className="absolute top-1 bottom-1 w-px bg-ink-muted" style={{ left: pct(x(stats.min)) }} />
                <div className="absolute top-1 bottom-1 w-px bg-ink-muted" style={{ left: pct(x(stats.max)) }} />
                {/* Box: the middle half of the requests. */}
                <div
                  className="absolute inset-y-0.5 rounded-sm border border-chart-p50 bg-accent-bg"
                  style={{ left: pct(x(stats.p25)), width: `max(3px, ${pct(x(stats.p75) - x(stats.p25))})` }}
                />
                <div className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-chart-p50" style={{ left: pct(x(stats.p50)) }} />
                <div className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-chart-p95" style={{ left: pct(x(stats.p95)) }} />
                <div className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-chart-p99" style={{ left: pct(x(stats.p99)) }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="relative mt-0.5 h-3.5 font-mono text-[10px] leading-none text-ink-muted tabular-nums">
        {ticks.map((tick, i) => (
          <span
            key={tick}
            className={`absolute top-0.5 ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}
            style={{ left: pct(x(tick)) }}
          >
            {formatTick(tick)}
          </span>
        ))}
      </div>
      {renderDetail && detailRow && <div className="mt-1.5">{renderDetail(detailRow)}</div>}
    </div>
  );
}

/** The glyph key for `BoxPlot`, each entry with its own explanation (`describe`) so the caller can
 *  wrap the label in a hover help. */
export function BoxPlotLegend({ describe }: { describe: (entry: "box" | "p50" | "p95" | "p99" | "whisker", label: ReactNode) => ReactNode }) {
  const entry = (key: "box" | "p50" | "p95" | "p99" | "whisker", swatch: ReactNode, label: string) => (
    <span key={key} className="inline-flex items-center gap-1">
      {swatch}
      {describe(key, label)}
    </span>
  );
  const bar = (color: string) => <span className={`inline-block h-3 w-[3px] rounded-full ${color}`} />;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-muted">
      {entry("box", <span className="inline-block h-2.5 w-4 rounded-sm border border-chart-p50 bg-accent-bg" />, "p25–p75")}
      {entry("p50", bar("bg-chart-p50"), "p50")}
      {entry("p95", bar("bg-chart-p95"), "p95")}
      {entry("p99", bar("bg-chart-p99"), "p99")}
      {entry("whisker", <span className="inline-block h-px w-4 bg-ink-muted" />, "min–max")}
    </div>
  );
}
