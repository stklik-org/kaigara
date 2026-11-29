/**
 * Minimal hand-rolled SVG chart primitives, deliberately dependency-free. uPlot is the
 * intended choice for streaming use because of its low CPU/memory footprint; swap these
 * for uPlot-backed equivalents behind the same prop shape if they ever have to stream.
 */

/** Maps `domain` onto `range` linearly. A zero-width domain (a flat series) maps everything to
 *  `range[0]` rather than dividing by zero. */
export function scaleLinear(domain: [number, number], range: [number, number]) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (v: number) => r0 + ((v - d0) / span) * (r1 - r0);
}

/** `[min, max]` of `values`, or `[0, 1]` for an empty series so callers still get a usable scale. */
export function extent(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  return [Math.min(...values), Math.max(...values)];
}

/** Formats a series as an SVG `points` list. Every chart here plots evenly-spaced samples, so the
 *  x position is always the sample's index run through `x`. */
export function polylinePoints(values: number[], x: (i: number) => number, y: (v: number) => number): string {
  return values.map((value, i) => `${x(i)},${y(value)}`).join(" ");
}

/** Evenly divides the chart width into `count` bands and centres a mark of `markRatio` of a band's
 *  width in each — the layout every categorical chart here (bars, histogram bins, box plots) uses,
 *  and the reason none of them recomputes `i * bandWidth + bandWidth / 2` itself. */
export function bandLayout(width: number, count: number, markRatio: number) {
  const bandWidth = width / Math.max(count, 1);
  return { markWidth: bandWidth * markRatio, centerOf: (i: number) => i * bandWidth + bandWidth / 2 };
}

/** The smallest "clean" number ≥ `value` — 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of
 *  ten — so an axis tops out at 50 or 1 200 rather than at 47.3, and never at nearly double its
 *  data (1 064 → 1 200, not 2 000). Anything ≤ 0 gives 1, so an empty series still has an axis. */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (step * magnitude >= value) return step * magnitude;
  }
  return 10 * magnitude;
}

/** Axis-tick formatting: in full under 10 000, compact (12K, 1.5M) above, at most one decimal. */
export function formatTick(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${trimDecimal(value / 1_000_000)}M`;
  if (abs >= 10_000) return `${trimDecimal(value / 1000)}K`;
  return Number.isInteger(value) ? value.toLocaleString("en-US") : trimDecimal(value);
}

function trimDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** Clean time-axis steps, in seconds: a minute is the target, finer for short runs, coarser for long. */
const TIME_STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

/**
 * Time-axis marks for a run spanning `start`..`end` seconds: every whole multiple of the smallest
 * clean step that splits the span into at most `maxTicks` intervals — so a 10-minute run is marked every minute, a
 * 2-minute run every 15 s, and a 2-hour run every 15 minutes. Marks fall on multiples of the step
 * (0:00, 1:00, 2:00…), not on offsets from `start`, so they read like a clock.
 */
export function timeTicks(start: number, end: number, maxTicks = 10): number[] {
  const span = end - start;
  if (!(span > 0)) return [start];
  const step = TIME_STEPS.find((s) => span / s <= maxTicks) ?? Math.ceil(span / maxTicks / 3600) * 3600;
  const ticks: number[] = [];
  for (let t = Math.ceil(start / step) * step; t <= end + 1e-9; t += step) ticks.push(t);
  return ticks;
}

/**
 * A base-10 log domain covering every positive value in `values`, widened outwards to whole
 * decades (3–700 ms → 1–1 000 ms) so its ticks land on 1, 10, 100… — latency spans orders of
 * magnitude, and on a linear axis a long tail squeezes the typical request into a sliver. Zero and
 * negative values are ignored when sizing (a 0 ms minimum is drawn at the left edge instead), and
 * a domain is always at least one decade wide.
 */
export function logDomain(values: number[]): [number, number] {
  const positive = values.filter((value) => value > 0 && Number.isFinite(value));
  if (positive.length === 0) return [1, 10];
  const lo = 10 ** Math.floor(Math.log10(Math.min(...positive)));
  const hi = Math.max(10 ** Math.ceil(Math.log10(Math.max(...positive))), lo * 10);
  return [lo, hi];
}

/** Maps a value onto 0..1 across a `logDomain`, clamping anything outside it (including 0). */
export function scaleLog([lo, hi]: [number, number]) {
  const l0 = Math.log10(lo);
  const span = Math.log10(hi) - l0 || 1;
  return (value: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(value, lo)) - l0) / span));
}

/** Tick values for a `logDomain`: every decade, plus 2× and 5× within each when it spans ≤2 decades
 *  (so a narrow axis is not left with just two marks). */
export function logTicks([lo, hi]: [number, number]): number[] {
  const decades = Math.round(Math.log10(hi / lo));
  const steps = decades <= 2 ? [1, 2, 5] : [1];
  const ticks: number[] = [];
  for (let magnitude = lo; magnitude <= hi * 1.0001; magnitude *= 10) {
    for (const step of steps) {
      const tick = Number((step * magnitude).toPrecision(6));
      if (tick <= hi * 1.0001) ticks.push(tick);
    }
  }
  return ticks;
}
