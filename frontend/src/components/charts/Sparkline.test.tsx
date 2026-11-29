import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Sparkline } from "./Sparkline";
import { formatElapsed, timeAxis } from "./timeAxis";

describe("timeAxis", () => {
  it("labels every minute of a 5-minute window, with 15-second minor ticks", () => {
    const axis = timeAxis(0, 300);
    expect(axis.major).toEqual([0, 60, 120, 180, 240, 300]);
    expect(axis.minor).toEqual([15, 30, 45, 75, 90, 105, 135, 150, 165, 195, 210, 225, 255, 270, 285]);
  });

  it("keeps round times as the window scrolls", () => {
    expect(timeAxis(437, 737).major).toEqual([480, 540, 600, 660, 720]);
  });

  it("scales the spacing to the span, never crowding past six intervals", () => {
    expect(timeAxis(0, 7).major).toEqual([0, 2, 4, 6]);
    expect(timeAxis(0, 7).minor).toEqual([]);
    expect(timeAxis(0, 3600).major.length).toBeLessThanOrEqual(7);
    expect(timeAxis(0, 1800).minor).toContain(60);
    expect(timeAxis(5, 5)).toEqual({ major: [5], minor: [] });
  });
});

describe("formatElapsed", () => {
  it("reads like the run clock", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(95)).toBe("1:35");
    expect(formatElapsed(3725)).toBe("1:02:05");
  });
});

describe("Sparkline", () => {
  it("labels the x-axis with run time when it knows where the values sit", () => {
    render(<Sparkline values={Array.from({ length: 120 }, () => 5)} time={{ startSeconds: 40, stepSeconds: 1 }} />);
    expect(screen.getByLabelText("Elapsed run time").textContent).toBe("1:001:302:002:30");
  });

  it("spans exactly the rolling window: 0:00–5:00 while young, then the last five minutes", () => {
    const { rerender, container } = render(
      <Sparkline values={Array.from({ length: 30 }, () => 5)} time={{ startSeconds: 0, stepSeconds: 1, windowSeconds: 300 }} />,
    );
    expect(screen.getByLabelText("Elapsed run time").textContent).toBe("0:001:002:003:004:005:00");
    // 30 points over 300 s: the line covers only the left tenth.
    const xs = () => container.querySelector("polyline")!.getAttribute("points")!.split(" ").map((p) => Number(p.split(",")[0]));
    expect(Math.max(...xs())).toBeCloseTo(29, 5);

    // 400 points (an over-long series) from t = 200: only 299..599 remains, ending at the right edge.
    rerender(<Sparkline values={Array.from({ length: 400 }, () => 5)} time={{ startSeconds: 200, stepSeconds: 1, windowSeconds: 300 }} />);
    expect(screen.getByLabelText("Elapsed run time").textContent).toBe("5:006:007:008:009:00");
    expect(xs().length).toBe(301); // 299 s … 599 s
    expect(Math.min(...xs())).toBeGreaterThanOrEqual(0);
  });

  it("draws no x-axis without a time reference", () => {
    render(<Sparkline values={[1, 2, 3]} />);
    expect(screen.queryByLabelText("Elapsed run time")).toBeNull();
  });
});
