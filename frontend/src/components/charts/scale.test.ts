import { describe, expect, it } from "vitest";
import { logDomain, logTicks, scaleLog, timeTicks } from "./scale";

describe("timeTicks", () => {
  it("marks a ten-minute run every minute", () => {
    expect(timeTicks(0, 600)).toEqual([0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600]);
  });

  it("uses a finer step for a short run and a coarser one for a long run", () => {
    expect(timeTicks(0, 120)).toEqual([0, 15, 30, 45, 60, 75, 90, 105, 120]);
    expect(timeTicks(0, 7200)).toEqual([0, 900, 1800, 2700, 3600, 4500, 5400, 6300, 7200]);
  });

  it("lands on clock multiples, not offsets from the start", () => {
    expect(timeTicks(1, 601)).toEqual([60, 120, 180, 240, 300, 360, 420, 480, 540, 600]);
  });

  it("never exceeds the requested number of marks, even beyond the step table", () => {
    expect(timeTicks(0, 200_000).length).toBeLessThanOrEqual(11);
    expect(timeTicks(5, 5)).toEqual([5]);
  });
});

describe("log scale", () => {
  it("widens to whole decades and ignores zero", () => {
    expect(logDomain([0, 3, 700])).toEqual([1, 1000]);
    expect(logDomain([0.4, 12])).toEqual([0.1, 100]);
    expect(logDomain([5, 5])).toEqual([1, 10]);
    expect(logDomain([0])).toEqual([1, 10]);
  });

  it("maps decades evenly and clamps outside the domain", () => {
    const x = scaleLog([1, 1000]);
    expect(x(1)).toBe(0);
    expect(x(10)).toBeCloseTo(1 / 3);
    expect(x(1000)).toBe(1);
    expect(x(0)).toBe(0);
    expect(x(5000)).toBe(1);
  });

  it("ticks every decade, with 2 and 5 on narrow axes", () => {
    expect(logTicks([1, 10000])).toEqual([1, 10, 100, 1000, 10000]);
    expect(logTicks([1, 100])).toEqual([1, 2, 5, 10, 20, 50, 100]);
  });
});
