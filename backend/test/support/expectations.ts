/**
 * What the authored timeline *says* should arrive, and how to compare it with what did.
 *
 * The expectation is derived from the metamodel itself — `LoadShape.rateAt()`, the one definition
 * of a shape's request rate that the Compose overlay chart also samples — never from the compiled
 * k6 plan. A test that derived its expectation from the plan would pass whenever the compiler and
 * the test agreed with each other, including when both were wrong.
 *
 * The comparison is on the **cumulative** request curve N(t) = "requests received by time t",
 * which makes the two tolerances one rule rather than two:
 *
 *   (1 − c)·E(t − τ) − s   ≤   N(t)   ≤   (1 + c)·E(t + τ) + s
 *
 * i.e. the observed curve must lie between the expected curve shifted τ seconds later and
 * τ seconds earlier, widened by c in count (plus s requests of slack for tiny counts). A load that
 * starts late, ends early, runs the wrong shape or sends the wrong total leaves that band.
 */

import assert from "node:assert/strict";
import { INSTANTANEOUS_WINDOW_SECONDS, IndividualShape, type LoadShape } from "@kaigara/shared-types";

/** `KAIGARA_ENGINE_TOLERANCE_SCALE=2` doubles every tolerance — for a shared CI runner, never for
 *  a quick local pass. */
const SCALE = Number(process.env.KAIGARA_ENGINE_TOLERANCE_SCALE ?? 1);

export const TOLERANCE = {
  /** Relative count error allowed (c). */
  count: 0.1 * SCALE,
  /** Timing error allowed, seconds (τ). */
  seconds: 0.5 * SCALE,
  /** Absolute slack in requests (s), so "expected 3, got 4" is not a failure on its own. */
  slackRequests: 1,
} as const;

/** One load as the author specified it, for the purposes of working out what it should send. */
export interface ExpectedLoad {
  shape: LoadShape;
  startSeconds: number;
  /** The authored duration — 0 for the instantaneous shapes. */
  durationSeconds: number;
  /** The share of the load's rate this request type carries (weight / total weight). Default 1. */
  share?: number;
}

/** How long a load's requests are spread over: its duration, or the fixed window an instantaneous
 *  shape is given. The same rule the Compose overlay and the compiler both follow. */
export function effectiveDuration(load: Pick<ExpectedLoad, "shape" | "durationSeconds">): number {
  return load.shape.instantaneous ? INSTANTANEOUS_WINDOW_SECONDS : load.durationSeconds;
}

export function windowOf(load: ExpectedLoad): { from: number; to: number } {
  return { from: load.startSeconds, to: load.startSeconds + effectiveDuration(load) };
}

const STEP_SECONDS = 0.01;

/** N(t) for one load: the integral of `rateAt` up to `t`. An individual load is a literal count,
 *  not a rate, so it is a step at its start. */
function cumulativeOf(load: ExpectedLoad): (t: number) => number {
  const share = load.share ?? 1;
  if (load.shape instanceof IndividualShape) {
    const count = load.shape.requestCount * share;
    return (t) => (t >= load.startSeconds ? count : 0);
  }

  const duration = effectiveDuration(load);
  const steps = Math.max(0, Math.round(duration / STEP_SECONDS));
  const table = new Float64Array(steps + 1);
  for (let i = 1; i <= steps; i++) {
    const mid = (i - 0.5) * STEP_SECONDS;
    table[i] = table[i - 1] + load.shape.rateAt(mid, duration) * share * STEP_SECONDS;
  }
  return (t) => {
    const local = t - load.startSeconds;
    if (local <= 0 || steps === 0) return 0;
    if (local >= duration) return table[steps];
    const position = local / STEP_SECONDS;
    const index = Math.floor(position);
    return table[index] + (table[index + 1] - table[index]) * (position - index);
  };
}

export type Curve = (t: number) => number;

/** The expected cumulative request count of several loads that all feed the same stream. */
export function expectedCurve(loads: ExpectedLoad[]): Curve {
  const parts = loads.map(cumulativeOf);
  return (t) => parts.reduce((sum, part) => sum + part(t), 0);
}

/** How many requests the loads should send in total. */
export function expectedTotal(loads: ExpectedLoad[]): number {
  const curve = expectedCurve(loads);
  const end = Math.max(0, ...loads.map((load) => windowOf(load).to));
  return curve(end + 1);
}

/** Number of values in `sorted` that are <= t. */
function countAtOrBefore(sorted: number[], t: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle] <= t) low = middle + 1;
    else high = middle;
  }
  return low;
}

export interface CurveCheck {
  /** What to call this stream in a failure message. */
  label: string;
  /** Observed arrival times, seconds from the start of the timeline. */
  times: number[];
  expected: Curve;
  /** Time after which nothing more is expected. */
  endSeconds: number;
}

/** Asserts that the observed arrivals follow the expected curve within the tolerances above. */
export function assertFollowsCurve({ label, times, expected, endSeconds }: CurveCheck): void {
  const sorted = [...times].sort((a, b) => a - b);
  const { count, seconds, slackRequests } = TOLERANCE;

  for (let t = 0; t <= endSeconds + 2; t += 0.1) {
    const observed = countAtOrBefore(sorted, t);
    const lower = (1 - count) * expected(t - seconds) - slackRequests;
    const upper = (1 + count) * expected(t + seconds) + slackRequests;
    assert.ok(
      observed >= lower && observed <= upper,
      `${label}: at t=${t.toFixed(1)}s ${observed} requests had arrived, expected between ${lower.toFixed(1)} and ${upper.toFixed(1)} ` +
        `(exact expectation ${expected(t).toFixed(1)}; tolerance ±${(count * 100).toFixed(0)}% / ±${seconds}s)`,
    );
  }

  const total = expected(endSeconds + 2);
  assert.ok(
    Math.abs(sorted.length - total) <= count * total + slackRequests,
    `${label}: ${sorted.length} requests in total, expected ${total.toFixed(1)} ±${(count * 100).toFixed(0)}%`,
  );
}

/** Window sizes, seconds, that `assertMatchesLoads` checks in addition to the cumulative curve. */
export const WINDOW_SECONDS = [1, 2, 5] as const;

/** Slack in requests for one window: a 1 s window of a 5/s load holds 5 ± 1, so a single request is noise. */
const WINDOW_SLACK_REQUESTS = 2;

/**
 * Per-window check: for each consecutive window [a, b) of `windowSeconds`, the number of arrivals must
 * lie between what the expected curve delivers in the *shrunk* window [a+τ, b−τ] (less c) and in the
 * *grown* one [a−τ, b+τ] (plus c). The cumulative check cannot see a stall that is later made up for;
 * this one can, because every window must be right on its own.
 */
export function assertWindowsMatch({ label, times, expected, endSeconds }: CurveCheck, windowSeconds: number): void {
  const sorted = [...times].sort((a, b) => a - b);
  const { count, seconds } = TOLERANCE;
  const slack = WINDOW_SLACK_REQUESTS * Math.max(1, TOLERANCE.count / 0.1);

  for (let from = 0; from < endSeconds + 1; from += windowSeconds) {
    const to = from + windowSeconds;
    const observed = countAtOrBefore(sorted, to) - countAtOrBefore(sorted, from);
    const shrunk = Math.max(0, expected(to - seconds) - expected(from + seconds));
    const grown = expected(to + seconds) - expected(from - seconds);
    const lower = (1 - count) * shrunk - slack;
    const upper = (1 + count) * grown + slack;
    assert.ok(
      observed >= lower && observed <= upper,
      `${label}: ${windowSeconds}s window [${from}s, ${to}s) held ${observed} requests, expected between ${lower.toFixed(1)} and ${upper.toFixed(1)} ` +
        `(exact expectation ${(expected(to) - expected(from)).toFixed(1)})`,
    );
  }
}

/** Asserts that nothing arrived before `from` or after `to` (each widened by the timing tolerance). */
export function assertWithinWindow(label: string, times: number[], from: number, to: number): void {
  if (times.length === 0) return;
  const { seconds } = TOLERANCE;
  const first = Math.min(...times);
  const last = Math.max(...times);
  assert.ok(first >= from - seconds, `${label}: first request at ${first.toFixed(2)}s, before the window opens at ${from}s`);
  assert.ok(last <= to + seconds, `${label}: last request at ${last.toFixed(2)}s, after the window closes at ${to}s`);
}

/** The usual one-stop check for a single stream of requests produced by `loads`. */
export function assertMatchesLoads(label: string, times: number[], loads: ExpectedLoad[]): void {
  const end = Math.max(0, ...loads.map((load) => windowOf(load).to));
  const start = Math.min(...loads.map((load) => windowOf(load).from));
  const check = { label, times, expected: expectedCurve(loads), endSeconds: end };
  assertFollowsCurve(check);
  for (const windowSeconds of WINDOW_SECONDS) assertWindowsMatch(check, windowSeconds);
  if (expectedTotal(loads) > 0) assertWithinWindow(label, times, start, end);
  else assert.equal(times.length, 0, `${label}: nothing was expected, but ${times.length} request(s) arrived`);
}
