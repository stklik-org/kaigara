/**
 * The shape configurations both the plan-level (fast) and the engine-level (k6) suites run through.
 * One table, so "every shape in several configurations" is stated once and cannot drift between
 * the tiers. `smoke` marks the one representative case per shape that the quick variant runs.
 */

import {
  BellShape,
  ConstantShape,
  IndividualShape,
  RampShape,
  SineShape,
  SpikeShape,
  type LoadShape,
  type LoadShapeKind,
} from "@kaigara/shared-types";

import type { ExpectedLoad } from "./expectations.ts";

export interface ShapeCase {
  name: string;
  kind: LoadShapeKind;
  shape: LoadShape;
  startSeconds: number;
  /** Authored duration; 0 for the instantaneous shapes (spike, individual). */
  durationSeconds: number;
  smoke?: true;
}

const sustained = (kind: LoadShapeKind, name: string, shape: LoadShape, durationSeconds: number, startSeconds = 0, smoke?: true): ShapeCase => ({
  kind,
  name,
  shape,
  startSeconds,
  durationSeconds,
  ...(smoke ? { smoke } : {}),
});

const instantaneous = (kind: LoadShapeKind, name: string, shape: LoadShape, startSeconds = 0, smoke?: true): ShapeCase =>
  sustained(kind, name, shape, 0, startSeconds, smoke);

export const SHAPE_CASES: ShapeCase[] = [
  sustained("constant", "10/s for 10s", new ConstantShape({ ratePerSec: 10 }), 10, 0, true),
  sustained("constant", "1/s for 10s", new ConstantShape({ ratePerSec: 1 }), 10),
  sustained("constant", "50/s for 8s, starting at 4s", new ConstantShape({ ratePerSec: 50 }), 8, 4),
  sustained("constant", "fractional 2.5/s for 10s", new ConstantShape({ ratePerSec: 2.5 }), 10),
  sustained("constant", "100/s for 6s", new ConstantShape({ ratePerSec: 100 }), 6),

  sustained("ramp", "up 0→60 over 12s", new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 60 }), 12, 0, true),
  sustained("ramp", "down 60→0 over 12s", new RampShape({ direction: "down", fromRatePerSec: 60, toRatePerSec: 0 }), 12),
  sustained("ramp", "up 10→50 over 10s", new RampShape({ direction: "up", fromRatePerSec: 10, toRatePerSec: 50 }), 10),
  sustained("ramp", "down 80→20 over 10s", new RampShape({ direction: "down", fromRatePerSec: 80, toRatePerSec: 20 }), 10),
  sustained("ramp", "flat 30→30 over 8s", new RampShape({ direction: "up", fromRatePerSec: 30, toRatePerSec: 30 }), 8),
  sustained("ramp", "steep 0→100 over 4s, starting at 3s", new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 100 }), 4, 3),

  sustained("sine", "rise base 30 amp 20 over 12s", new SineShape({ baseRatePerSec: 30, amplitudeRatePerSec: 20, direction: "rise" }), 12, 0, true),
  sustained("sine", "fall base 30 amp 20 over 12s", new SineShape({ baseRatePerSec: 30, amplitudeRatePerSec: 20, direction: "fall" }), 12),
  sustained("sine", "amplitude above base (clipped at zero)", new SineShape({ baseRatePerSec: 10, amplitudeRatePerSec: 20, direction: "rise" }), 12),
  sustained("sine", "short 6s period", new SineShape({ baseRatePerSec: 20, amplitudeRatePerSec: 10, direction: "rise" }), 6),

  sustained("bell", "peak 40 over 12s", new BellShape({ peakRatePerSec: 40 }), 12, 0, true),
  sustained("bell", "peak 90 over 8s", new BellShape({ peakRatePerSec: 90 }), 8),
  sustained("bell", "peak 30 over 10s, starting at 5s", new BellShape({ peakRatePerSec: 30 }), 10, 5),

  instantaneous("spike", "20/s burst", new SpikeShape({ magnitudeRatePerSec: 20 }), 0, true),
  instantaneous("spike", "100/s burst", new SpikeShape({ magnitudeRatePerSec: 100 })),
  instantaneous("spike", "20/s burst, starting at 5s", new SpikeShape({ magnitudeRatePerSec: 20 }), 5),
  instantaneous("spike", "1/s burst", new SpikeShape({ magnitudeRatePerSec: 1 })),

  instantaneous("individual", "1 request", new IndividualShape({ requestCount: 1 }), 0, true),
  instantaneous("individual", "5 requests", new IndividualShape({ requestCount: 5 })),
  instantaneous("individual", "50 requests", new IndividualShape({ requestCount: 50 })),
  instantaneous("individual", "5 requests, starting at 4s", new IndividualShape({ requestCount: 5 }), 4),
];

export function expectedLoadOf(shapeCase: ShapeCase, share = 1): ExpectedLoad {
  return { shape: shapeCase.shape, startSeconds: shapeCase.startSeconds, durationSeconds: shapeCase.durationSeconds, share };
}

/** The extensive suite runs every case; `KAIGARA_ENGINE_SUITE=smoke` runs one per shape. */
export function selectedCases(): ShapeCase[] {
  return process.env.KAIGARA_ENGINE_SUITE === "smoke" ? SHAPE_CASES.filter((c) => c.smoke) : SHAPE_CASES;
}
