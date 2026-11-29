/** The time axis of the Run screen's req/s sparkline: which run times get a marker, and how they read. */

/** Run time as `m:ss`, or `h:mm:ss` from an hour on — the same reading as the header's clock. */
export function formatElapsed(totalSeconds: number): string {
  const whole = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = (whole % 60).toString().padStart(2, "0");
  return hours > 0 ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

/** Tick spacings a reader can count in: whole seconds, then minutes, then hours. */
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600];
/** At most this many labelled intervals — a 5-minute window gets one label per minute. */
const MAX_MAJOR_INTERVALS = 6;
/** Minor ticks split a major interval into at least this many parts (a minute into 15 s). */
const MIN_MINOR_PARTS = 3;

function ticksEvery(step: number, from: number, to: number): number[] {
  const ticks: number[] = [];
  for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + 1e-9; t += step) ticks.push(t + 0); // + 0 turns the -0 that Math.ceil(-ε) yields into 0
  return ticks;
}

export interface TimeAxis {
  /** Labelled run times, at round spacing. */
  major: number[];
  /** Unlabelled ticks between them (none where the major step is too small to divide). */
  minor: number[];
}

/**
 * Round-numbered run times inside `[from, to]`: at most {@link MAX_MAJOR_INTERVALS} + 1 labelled
 * majors (so labels never crowd a narrow panel), plus minors at the largest round step that splits
 * a major interval into ≥ {@link MIN_MINOR_PARTS} parts — 15 s inside a minute, 1 min inside 5.
 */
export function timeAxis(from: number, to: number): TimeAxis {
  const span = to - from;
  if (!(span > 0)) return { major: [from], minor: [] };

  const majorStep =
    TIME_STEPS.find((step) => span / step <= MAX_MAJOR_INTERVALS) ?? Math.ceil(span / MAX_MAJOR_INTERVALS / 3600) * 3600;
  const minorStep = [...TIME_STEPS].reverse().find((step) => step < majorStep && majorStep % step === 0 && majorStep / step >= MIN_MINOR_PARTS);

  const major = ticksEvery(majorStep, from, to);
  const minor = minorStep ? ticksEvery(minorStep, from, to).filter((t) => t % majorStep !== 0) : [];
  return { major, minor };
}
