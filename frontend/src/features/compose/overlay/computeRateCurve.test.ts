import { describe, expect, it } from "vitest";
import {
  BellShape,
  ConstantShape,
  IndividualShape,
  Load,
  RampShape,
  RequestComposition,
  SpikeShape,
  Track,
  type LoadShape,
} from "@kaigara/shared-types";
import { INSTANTANEOUS_VISUAL_SECONDS } from "../timeline/shapeVisuals";
import { computeTrackRateCurves } from "./computeRateCurve";

function load(id: string, startSeconds: number, durationSeconds: number, shape: LoadShape): Load {
  return new Load({ id, startSeconds, durationSeconds, shape, requests: RequestComposition.empty() });
}

function track(id: string, loads: Load[], color = "#2977d6"): Track {
  return new Track({ id, label: id.toUpperCase(), color, loads });
}

describe("computeTrackRateCurves", () => {
  it("samples 121 evenly spaced points per track, whatever the timeline length", () => {
    for (const total of [30, 60, 3600]) {
      const [curve] = computeTrackRateCurves([track("a", [])], total);
      expect(curve.values).toHaveLength(121);
    }
  });

  it("returns one curve per track, carrying its id, label and colour", () => {
    const curves = computeTrackRateCurves([track("a", [], "#111111"), track("b", [], "#222222")], 60);
    expect(curves.map((c) => [c.trackId, c.label, c.color])).toEqual([
      ["a", "A", "#111111"],
      ["b", "B", "#222222"],
    ]);
  });

  it("is zero where no load is active and the load's rate inside its window", () => {
    // 120 samples over 120 s → one sample per second.
    const [curve] = computeTrackRateCurves([track("a", [load("l", 20, 40, new ConstantShape({ ratePerSec: 7 }))])], 120);
    expect(curve.values[19]).toBe(0);
    expect(curve.values[20]).toBe(7);
    expect(curve.values[60]).toBe(7);
    expect(curve.values[61]).toBe(0);
  });

  it("follows the shape's own curve — a ramp climbs across its window", () => {
    const ramp = new RampShape({ direction: "up", fromRatePerSec: 0, toRatePerSec: 60 });
    const [curve] = computeTrackRateCurves([track("a", [load("l", 0, 60, ramp)])], 120);
    expect(curve.values[0]).toBe(0);
    expect(curve.values[30]).toBeCloseTo(30);
    expect(curve.values[60]).toBeCloseTo(60);
    expect(curve.values[61]).toBe(0);
  });

  it("sums overlapping loads within a track", () => {
    const [curve] = computeTrackRateCurves(
      [track("a", [load("l1", 0, 60, new ConstantShape({ ratePerSec: 5 })), load("l2", 30, 60, new ConstantShape({ ratePerSec: 3 }))])],
      120,
    );
    expect(curve.values[10]).toBe(5);
    expect(curve.values[40]).toBe(8);
    expect(curve.values[80]).toBe(3);
  });

  it("keeps tracks independent of each other", () => {
    const curves = computeTrackRateCurves(
      [track("a", [load("l1", 0, 60, new ConstantShape({ ratePerSec: 5 }))]), track("b", [load("l2", 0, 60, new ConstantShape({ ratePerSec: 9 }))])],
      120,
    );
    expect(curves[0].values[10]).toBe(5);
    expect(curves[1].values[10]).toBe(9);
  });

  it("widens an instantaneous load over the visual window although its duration is 0", () => {
    const [curve] = computeTrackRateCurves([track("a", [load("l", 10, 0, new SpikeShape({ magnitudeRatePerSec: 200 }))])], 120);
    expect(curve.values[9]).toBe(0);
    for (let t = 10; t <= 10 + INSTANTANEOUS_VISUAL_SECONDS; t++) expect(curve.values[t]).toBe(200);
    expect(curve.values[10 + INSTANTANEOUS_VISUAL_SECONDS + 1]).toBe(0);
  });

  it("spreads an individual load's request count over the visual window", () => {
    const [curve] = computeTrackRateCurves([track("a", [load("l", 0, 0, new IndividualShape({ requestCount: 12 }))])], 120);
    expect(curve.values[0]).toBeCloseTo(12 / INSTANTANEOUS_VISUAL_SECONDS);
  });

  it("is zero at both ends of a bell", () => {
    const [curve] = computeTrackRateCurves([track("a", [load("l", 0, 120, new BellShape({ peakRatePerSec: 50 }))])], 120);
    expect(curve.values[0]).toBeCloseTo(0);
    expect(curve.values[60]).toBeCloseTo(50);
    expect(curve.values[120]).toBeCloseTo(0);
  });

  it("gives a colourless track a palette colour rather than none", () => {
    const [curve] = computeTrackRateCurves([new Track({ id: "a", label: "A", loads: [] })], 60);
    expect(curve.color).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
